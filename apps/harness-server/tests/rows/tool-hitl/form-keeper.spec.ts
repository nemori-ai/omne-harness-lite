import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  CardRefSchema,
  OperationRefSchema,
  type FormSecretKey,
} from '@omne-harness/human-intervention'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { parseSecretText } from '@omne-harness/settings'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import {
  FORM_SECRET_OWNER,
  FORM_SECRET_PURPOSE,
  formSecretKeeper,
} from '../../../src/rows/tool-hitl/form-keeper.ts'
import type { TrustedCustody } from '../../../src/rows/secret-custody/trusted.ts'
import { fixtureTenant } from '../../entry/support.ts'

const textOf = (tenant: TenantId) => {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('fixture tenant')
  return text.value
}
const alice = { id: fixtureTenant('a'), text: textOf(fixtureTenant('a')) }
const bob = { id: fixtureTenant('b'), text: textOf(fixtureTenant('b')) }

function vault() {
  const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'form-keeper-'))), 'vault.json')
  const created = createSecretVault({ keys: UNPROTECTED, path })
  if (created.kind !== 'open') throw new Error(`vault: ${created.kind}`)
  return { custody: created.vault }
}
const keyOf = (
  tenant: string,
  field = 'password',
  operationId = 'submit-1',
  cardId = 'answer',
): FormSecretKey => ({
  card: CardRefSchema.parse({ request: { tenantRef: tenant, requestId: 'request "1"' }, cardId }),
  field,
  submission: OperationRefSchema.parse({ tenantRef: tenant, actorRef: 'actor/1', operationId }),
})
const KEY = keyOf(alice.text)

it('gives back the value as the person typed it: edge spaces, line breaks and control characters stay', async () => {
  const { custody } = vault()
  const keeper = formSecretKeeper(() => custody, alice)
  const typed = '  line one\r\n\tline two \u0000\u007f "quoted" \\ 密码 😀  '
  expect(await keeper.take(KEY)).toBe('absent')
  expect(await keeper.put(KEY, typed)).toBe('written')
  expect(await keeper.take(KEY)).toEqual({ kind: 'secret', text: typed })
  expect(await keeper.put(KEY, 'again')).toBe('written')
  expect(await keeper.take(KEY)).toEqual({ kind: 'secret', text: 'again' })
})

it('keeps every field of every submission at its own place, and lists the places of this tenant only', async () => {
  const { custody } = vault()
  const keeper = formSecretKeeper(() => custody, alice)
  const keys = [
    KEY,
    keyOf(alice.text, 'pin'),
    keyOf(alice.text, 'password', 'submit-2'),
    keyOf(alice.text, 'password', 'submit-1', 'other-card'),
  ]
  for (const [index, key] of keys.entries())
    expect(await keeper.put(key, `v${index}`)).toBe('written')
  for (const [index, key] of keys.entries())
    expect(await keeper.take(key)).toEqual({ kind: 'secret', text: `v${index}` })
  // A secret another owner keeps for the same tenant, and a form secret of another tenant.
  const other = parseSecretText('a-token')
  if (!other.ok) throw new Error('sample')
  const scope = { layer: 'tenant', tenant: alice.id } as const
  custody.bind(
    { scope, target: { owner: 'mcp', key: 'desk' }, purpose: 'setting' },
    other.value,
    null,
  )
  expect(await formSecretKeeper(() => custody, bob).put(keyOf(bob.text), 'bob')).toBe('written')

  const held = await keeper.held()
  expect(held).toHaveLength(4)
  expect(held).toEqual(expect.arrayContaining(keys))
  expect(await formSecretKeeper(() => custody, bob).held()).toEqual([keyOf(bob.text)])

  expect(await keeper.remove(KEY)).toBe('removed')
  expect(await keeper.remove(KEY)).toBe('absent')
  expect(await keeper.take(KEY)).toBe('absent')
  expect(await keeper.held()).toHaveLength(3)
})

it('binds under the owner and the purpose human intervention declares, in the scope of the tenant', async () => {
  const { custody } = vault()
  await formSecretKeeper(() => custody, alice).put(KEY, 'typed')
  expect(custody.list({ layer: 'tenant', tenant: alice.id }, null, 10)).toMatchObject({
    entries: [
      {
        target: {
          owner: FORM_SECRET_OWNER,
          key: JSON.stringify(['request "1"', 'answer', 'password', 'actor/1', 'submit-1']),
        },
        purpose: FORM_SECRET_PURPOSE,
      },
    ],
  })
  expect(custody.list({ layer: 'tenant', tenant: bob.id }, null, 10)).toMatchObject({ entries: [] })
})

it('has no place for a key of another tenant', async () => {
  const { custody } = vault()
  const keeper = formSecretKeeper(() => custody, alice)
  expect(await keeper.put(KEY, 'mine')).toBe('written')
  for (const foreign of [
    keyOf(bob.text),
    { ...KEY, submission: keyOf(bob.text).submission },
    { ...KEY, card: keyOf(bob.text).card },
  ]) {
    expect(await keeper.put(foreign, 'x')).toBe('not-written')
    expect(await keeper.take(foreign)).toBe('absent')
    expect(await keeper.remove(foreign)).toBe('absent')
  }
  expect(await keeper.held()).toEqual([KEY])
  expect(await keeper.take(KEY)).toEqual({ kind: 'secret', text: 'mine' })
})

it('says so when the custody is away, did not write, or threw', async () => {
  const away = formSecretKeeper(() => undefined, alice)
  expect(await away.put(KEY, 'x')).toBe('not-written')
  expect(await away.take(KEY)).toBe('unavailable')
  expect(await away.remove(KEY)).toBe('unconfirmed')
  expect(await away.held()).toBe('unavailable')

  const answering = (custody: Partial<TrustedCustody>) =>
    formSecretKeeper(() => custody as TrustedCustody, alice)
  for (const [answer, said] of [
    ['not-written', 'not-written'],
    ['unconfirmed', 'unconfirmed'],
    ['denied', 'not-written'],
  ] as const)
    expect(await answering({ bind: () => answer }).put(KEY, 'x')).toBe(said)
  for (const answer of ['not-written', 'unconfirmed', 'denied'] as const)
    expect(await answering({ unbind: () => answer }).remove(KEY)).toBe('unconfirmed')
  for (const answer of ['denied', 'unavailable'] as const) {
    expect(await answering({ use: () => answer }).take(KEY)).toBe('unavailable')
    expect(await answering({ list: () => answer }).held()).toBe('unavailable')
  }
  const thrown = () => {
    throw new Error('the custody broke')
  }
  const broken = answering({ bind: thrown, unbind: thrown, use: thrown, list: thrown })
  expect(await broken.put(KEY, 'x')).toBe('unconfirmed')
  expect(await broken.take(KEY)).toBe('unavailable')
  expect(await broken.remove(KEY)).toBe('unconfirmed')
  expect(await broken.held()).toBe('unavailable')
})

it('does not write a value past the bound of a custodian, and does not read a value it did not write', async () => {
  const { custody } = vault()
  const keeper = formSecretKeeper(() => custody, alice)
  expect(await keeper.put(KEY, 'j'.repeat(65_534))).toBe('written')
  expect(await keeper.put(keyOf(alice.text, 'pin'), 'j'.repeat(65_535))).toBe('not-written')
  const raw = parseSecretText('not a JSON string')
  if (!raw.ok) throw new Error('sample')
  const place = { layer: 'tenant', tenant: alice.id } as const
  const target = {
    owner: FORM_SECRET_OWNER,
    key: JSON.stringify(['request "1"', 'answer', 'pin', 'actor/1', 'submit-1']),
  }
  custody.bind({ scope: place, target, purpose: FORM_SECRET_PURPOSE }, raw.value, null)
  expect(await keeper.take(keyOf(alice.text, 'pin'))).toBe('unavailable')
  // Not listed: a key that is no key of a form, another owner's binding under this purpose, this owner's under another.
  for (const [owner, key, purpose] of [
    [FORM_SECRET_OWNER, 'words', FORM_SECRET_PURPOSE],
    [FORM_SECRET_OWNER, '[1,2,3]', FORM_SECRET_PURPOSE],
    ['someone-else', target.key, FORM_SECRET_PURPOSE],
    [FORM_SECRET_OWNER, target.key.replace('pin', 'other'), 'another-purpose'],
  ] as const)
    expect(custody.bind({ scope: place, target: { owner, key }, purpose }, raw.value, null)).toBe(
      'written',
    )
  expect(await keeper.held()).toHaveLength(2)
})

it('reads the whole list when it is longer than one page', async () => {
  const { custody } = vault()
  const keeper = formSecretKeeper(() => custody, alice)
  const pages: number[] = []
  const paged = formSecretKeeper(
    () => ({
      ...custody,
      bind: custody.bind,
      unbind: custody.unbind,
      use: custody.use,
      list: (scope, after, limit) => {
        const page = custody.list(scope, after, 2)
        pages.push(limit)
        return page
      },
    }),
    alice,
  )
  for (let index = 0; index < 5; index += 1)
    await keeper.put(keyOf(alice.text, 'password', `submit-${index}`), 'v')
  expect(await paged.held()).toHaveLength(5)
  expect(pages).toEqual([200, 200, 200])
})
