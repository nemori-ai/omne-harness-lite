import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { readSecretReference } from '@omne-harness/tool-contract'
import {
  REMEMBERED_KEEPER,
  REMEMBERED_OWNER,
  REMEMBERED_PURPOSE,
  rememberedSecrets,
} from '../../../src/rows/execution-host/remembered-secrets.ts'
import type { TrustedCustody } from '../../../src/rows/secret-custody/trusted.ts'
import { fixtureTenant } from '../../entry/support.ts'

const SITE = 'https://shop.example.com'
const alice = fixtureTenant('a')
const bob = fixtureTenant('b')

function vault() {
  const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'remembered-'))), 'vault.json')
  const created = createSecretVault({ keys: UNPROTECTED, path })
  if (created.kind !== 'open') throw new Error(`vault: ${created.kind}`)
  return created.vault
}
const bodyOf = (reference: string) => readSecretReference(reference)?.body ?? ''

describe('what a tenant had the browser remember', () => {
  it('is kept per site and name, as typed, and taken by its reference for that site only', async () => {
    const custody = vault()
    const kept = rememberedSecrets(() => custody, alice)
    expect(await kept.names(SITE)).toEqual([])
    expect(await kept.put(SITE, 'username', ' ada ')).toBe('written')
    expect(await kept.put(SITE, 'password', 'p\nw')).toBe('written')
    const names = await kept.names(SITE)
    if (names === 'unavailable') throw new Error('names')
    expect(names.map(each => each.name).sort()).toEqual(['password', 'username'])
    for (const { reference } of names)
      expect(readSecretReference(reference)?.keeper).toBe(REMEMBERED_KEEPER)
    const password = names.find(each => each.name === 'password')?.reference ?? ''
    expect(await kept.take(bodyOf(password), SITE)).toEqual({
      kind: 'secret',
      text: 'p\nw',
      remembered: true,
    })
    expect(await kept.take(bodyOf(password), 'https://other.example.com')).toEqual({
      kind: 'refused',
      reason: 'wrong-destination',
    })
    expect(await kept.names('https://other.example.com')).toEqual([])
  })

  it('takes a second value for a name in place of the first; the same value again is written', async () => {
    const custody = vault()
    const kept = rememberedSecrets(() => custody, alice)
    await kept.put(SITE, 'password', 'old')
    expect(await kept.put(SITE, 'password', 'new')).toBe('written')
    expect(await kept.put(SITE, 'password', 'new')).toBe('written')
    const [only] = (await kept.names(SITE)) as readonly { reference: string }[]
    expect(await kept.take(bodyOf(only?.reference ?? ''), SITE)).toMatchObject({ text: 'new' })
  })

  it('belongs to its tenant, under the owner and purpose the browser declares', async () => {
    const custody = vault()
    await rememberedSecrets(() => custody, alice).put(SITE, 'password', 'a-pass')
    expect(await rememberedSecrets(() => custody, bob).names(SITE)).toEqual([])
    const page = custody.list({ layer: 'tenant', tenant: alice }, null, 10)
    if (typeof page === 'string') throw new Error(page)
    expect(page.entries.map(entry => [entry.target.owner, entry.purpose])).toEqual([
      [REMEMBERED_OWNER, REMEMBERED_PURPOSE],
    ])
  })

  it('gives no value for a body it cannot read or a name nothing was remembered under', async () => {
    const kept = rememberedSecrets(() => vault(), alice)
    const none = { kind: 'refused', reason: 'no-secret' }
    expect(await kept.take('not-a-place', SITE)).toEqual(none)
    expect(
      await kept.take(Buffer.from(JSON.stringify([SITE, 'pin'])).toString('base64url'), SITE),
    ).toEqual(none)
  })

  it('says so when the custody is away, did not write, or threw', async () => {
    const away = rememberedSecrets(() => undefined, alice)
    expect(await away.names(SITE)).toBe('unavailable')
    expect(await away.put(SITE, 'password', 'x')).toBe('not-written')
    const body = Buffer.from(JSON.stringify([SITE, 'password'])).toString('base64url')
    expect(await away.take(body, SITE)).toEqual({ kind: 'refused', reason: 'no-secret' })
    const answering = (custody: Partial<TrustedCustody>) =>
      rememberedSecrets(() => custody as TrustedCustody, alice)
    for (const [answer, said] of [
      ['not-written', 'not-written'],
      ['unconfirmed', 'unconfirmed'],
      ['denied', 'not-written'],
    ] as const)
      expect(await answering({ bind: () => answer }).put(SITE, 'password', 'x')).toBe(said)
    const thrown = () => {
      throw new Error('the custody broke')
    }
    expect(await answering({ bind: thrown }).put(SITE, 'password', 'x')).toBe('unconfirmed')
    expect(await answering({ list: thrown }).names(SITE)).toBe('unavailable')
  })
})
