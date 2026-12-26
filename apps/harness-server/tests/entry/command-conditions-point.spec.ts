import { Context } from '@deepseek-ai/cordis'
import type { Scope } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import {
  COMMAND_CONDITIONS_POINT,
  conditionsOf,
  putSessionConditions,
} from '../../src/entry/command-conditions-point.ts'
import { holdListing } from '../../src/entry/official-listing.ts'
import { tenantScope } from '../../src/entry/tenant-scope.ts'

const read = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!read.ok) throw new Error('fixture tenant')
const TENANT = read.value
const condition = { when: [{ listed: 'x.work' }], says: 'no x here' }

/** A deployment that lists an official Plugin with the conditions `listed` on the point. */
async function world(...listed: readonly string[]) {
  const ctx = new Context()
  await ctx.plugin(DynamisService)
  putSessionConditions(ctx)
  const keysAt = (point: string) => (point === COMMAND_CONDITIONS_POINT ? listed : [])
  holdListing(ctx, { keysAt, supplies: () => false })
  const put = (key: string, item: { says?: string; when: unknown }, scope: Scope = []) =>
    ctx.plugin({
      name: `puts ${key}: ${String(item.says)}`,
      inject: ['dynamis'],
      apply: (own: Context) =>
        own.dynamis.put([
          {
            point: COMMAND_CONDITIONS_POINT,
            key,
            id: '',
            rank: 0,
            scope,
            digest: `${key}: ${String(item.says)}`,
            item,
          },
        ]),
    })
  return { put, of: (name: string) => conditionsOf(ctx)(TENANT, name) }
}

it('a condition is found while it is put, those of the session among them', async () => {
  const { put, of } = await world('examining')
  await put('examining', condition)
  expect(of('examining')).toEqual({ kind: 'found', condition })
  expect(of('person-present')).toMatchObject({ kind: 'found' })
})

it('one the deployment lists and nobody puts now is not known; one it does not list is none', async () => {
  const { of } = await world('examining')
  expect(of('examining')).toMatchObject({ kind: 'unavailable' })
  expect(of('elsewhere')).toEqual({ kind: 'absent' })
})

it('one two put with different contents is not known, and one not in shape is not taken', async () => {
  const { put, of } = await world()
  await put('twice', condition)
  await put('twice', { ...condition, says: 'another' })
  await put('odd', { when: 'always' })
  expect(of('twice')).toMatchObject({ kind: 'unavailable' })
  expect(of('odd')).toEqual({ kind: 'absent' })
})

it('a name without a dot is of the release: one a tenant puts under it is not taken, one under a name of its own is', async () => {
  const { put, of } = await world()
  const own = tenantScope(TENANT)
  await put('plain', condition, own)
  await put('notes.open', condition, own)
  expect(of('plain')).toEqual({ kind: 'absent' })
  expect(of('notes.open')).toEqual({ kind: 'found', condition })
})

it('nothing is known without a registry', () => {
  expect(conditionsOf(new Context())(TENANT, 'examining')).toMatchObject({ kind: 'unavailable' })
})
