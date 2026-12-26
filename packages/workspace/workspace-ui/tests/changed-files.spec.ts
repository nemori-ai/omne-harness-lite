import { expect, it } from 'vitest'
import { changedFiles } from '../src/model/changed-files.ts'
import type { FreshFiles } from '../src/model/fresh-files.ts'
import type { Attached } from '../src/ports.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const at = { tenant: TENANT, session: 'ses_a' }
const place = (workspace: string) => ({
  workspace,
  instance: 'in_1',
  subdirectory: null,
  name: workspace,
  writable: true,
  standing: { kind: 'usable' as const },
})
const fresh: Readonly<Record<string, FreshFiles>> = {
  shop: new Map([
    ['src/a.ts', { position: 3, version: null, isNew: false }],
    ['src/b.ts', { position: 9, version: null, isNew: true }],
  ]),
}
const recent = (attached: Attached) =>
  changedFiles(
    {
      get: () => ({ read: () => attached, subscribe: () => () => undefined, choose: () => true }),
      subscribe: () => () => undefined,
    },
    { of: ({ workspace }) => fresh[workspace] ?? new Map() },
  ).recent(at)

it('names the files others changed where the session works, the latest first', () => {
  const attached = {
    kind: 'attached',
    through: null,
    places: [place('shop'), place('docs')],
  } as const
  expect(recent(attached)).toEqual([
    { source: 'workspace', identity: '["workspace","shop","in_1","src/b.ts"]' },
    { source: 'workspace', identity: '["workspace","shop","in_1","src/a.ts"]' },
  ])
})

it('names none while it is not known where the session works', () => {
  expect([recent({ kind: 'unread' }), recent({ kind: 'none' })]).toEqual([[], []])
})
