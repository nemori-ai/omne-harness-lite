import { expect, it } from 'vitest'
import type { Json, ResourceRef } from '@omne-harness/drb-contract'
import { instanceId } from '@omne-harness/workspace-contract'
import { ASKER, INSTANCE, member, ROOT, workspaceWorld } from './world.ts'

const written = (identity: string, scope?: Json): ResourceRef => ({
  kind: 'workspace',
  identity,
  ...(scope === undefined ? {} : { scope }),
})

function named() {
  const w = workspaceWorld()
  const at = { workspace: 'ws-1', instance: instanceId(INSTANCE)! }
  w.places.set(ROOT, { ...at, directory: null })
  w.places.set(`${ROOT}/drafts`, { ...at, directory: 'drafts' })
  return { ...w, ask: (ref: ResourceRef) => w.kind.named!(ref, ASKER) }
}

it.each([
  ['the root', written(ROOT), { instance: INSTANCE }],
  ['one to read', written(ROOT, { readonly: true }), { instance: INSTANCE, readonly: true }],
  ['one below', written(`${ROOT}/drafts`), { instance: INSTANCE, directory: 'drafts' }],
  [
    'one below, in the scope',
    written(ROOT, { directory: 'drafts', keeps: true }),
    { instance: INSTANCE, directory: 'drafts', keeps: true },
  ],
] as const)('keeps a directory by the ids of where it is: %s', async (_what, ref, scope) => {
  expect(await named().ask(ref)).toEqual({ state: 'named', ref: member(scope) })
})

it('takes ids as they are, and looks nothing up for them', async () => {
  const w = named()
  for (const ref of [member({ instance: INSTANCE }), member(), member('x'), written('drafts')])
    expect(await w.ask(ref)).toEqual({ state: 'named', ref })
  expect(w.looked).toEqual([])
})

it.each([
  ['in no workspace', written('/elsewhere')],
  ['with an instance beside it', written(ROOT, { instance: INSTANCE })],
  ['leaving it by the scope', written(ROOT, { directory: '../other' })],
  ['with a scope that is none', written(ROOT, 'drafts')],
] as const)('names nothing for a directory %s, and says what to give', async (_what, ref) => {
  const answer = await named().ask(ref)
  expect(answer).toMatchObject({
    state: 'not-found',
    next: expect.stringContaining('absolute path'),
  })
})

it('does not say a directory is not there when that cannot be told', async () => {
  const w = named()
  w.goesAway('the workspace row is not there')
  const reason = 'the workspace row is not there'
  expect(await w.ask(written(ROOT))).toEqual({ state: 'basis-unavailable', reason })
})
