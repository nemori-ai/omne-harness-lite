import { expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  workspaceCodec,
} from '@omne-harness/legal-identity'
import type {
  FixedToolRequest,
  ToolCallId,
  ToolFileTouch,
  ToolFileTouches,
} from '@omne-harness/tool-contract'
import type { ChangeRecorded, MadeChange } from '@omne-harness/workspace-contract'
import { changeKeepingReader } from '../../../src/rows/workspace/change-keeping.ts'
import { canonicalDigest } from '@omne-harness/tool'
import { recordToolChange } from '../../../src/rows/workspace/tool-changes.ts'

const organization = organizationCodec.parse(`org_${'1'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok) throw new Error('fixture identity did not parse')
const tenantA = tenant(organization.value, account.value)

const DAY = 24 * 60 * 60 * 1_000
const call = 'call-1' as ToolCallId
const digest = `sha256:${'a'.repeat(64)}` as const
const workspace = workspaceCodec.parse('wsp_00000000000000000000000001')

const WORKSPACE = 'wsp_00000000000000000000000001'
const [ONE, TWO] = [1, 2].map(n => `wsi_${String(n).padStart(26, '0')}`) as [string, string]
const idIn = (instance: string) => `call:${canonicalDigest([call, instance])}`
const removed = (atMs = 1) =>
  ({ kind: 'removed', atMs, path: 'c', isDirectory: false, before: null }) as const
const read = { kind: 'read', atMs: 9, path: 'a', version: digest, stamp: null } as const
const filesIn = (instance: string, ...files: readonly ToolFileTouch[]) => ({
  workspace: WORKSPACE,
  instance,
  files,
})
const roots = [ONE, TWO].map(instance => ({
  path: `/${instance}`,
  workspace: { id: { name: 'WorkspaceId', text: WORKSPACE }, instance, root: `/${instance}` },
}))

async function told(
  touches: ToolFileTouches,
  answer: ChangeRecorded = { kind: 'recorded', position: 1 },
) {
  const recorded: { of: unknown; at: unknown; change: MadeChange }[] = []
  const missed: unknown[] = []
  const why = await recordToolChange(
    {
      async record(of, at, change) {
        recorded.push({ of, at, change })
        return answer
      },
      missed: async (_, { instance }) => missed.push(instance) > 0,
    },
    {
      principal: 'someone',
      tenant: tenantA,
      call,
      request: { directory: { path: '/', roots } } as unknown as FixedToolRequest,
    },
    touches,
  )
  return { recorded, missed, why }
}

it('records what a call changed in its instance, by the call, under who made it and when', async () => {
  const stamp = null
  const lines = { places: [], more: 1 }
  const files = [
    { kind: 'written', atMs: 2, path: 'a', before: 'absent', version: digest, stamp, lines },
    { kind: 'moved', atMs: 3, from: 'a', path: 'b', isDirectory: false, stamp },
    { kind: 'removed', atMs: 1, path: 'c', isDirectory: true, before: null },
    read,
  ] as const
  const all = await told({ instances: [filesIn(ONE, ...files)], isWhole: true })
  expect(all).toMatchObject({ missed: [], why: [] })
  expect(all.recorded).toEqual([
    {
      of: tenantA,
      at: { workspace: workspace.ok ? workspace.value : null, instance: ONE },
      change: {
        id: idIn(ONE),
        atMs: 3,
        by: { reference: 'call:call-1', name: 'agent' },
        files: [
          { kind: 'written', path: 'a', before: 'absent', after: digest, lines },
          { kind: 'moved', from: 'a', path: 'b' },
          { kind: 'removed', path: 'c', before: null },
        ],
      },
    },
  ])
})

it('records by itself what was done in each instance', async () => {
  const instances = [filesIn(ONE, removed()), filesIn(TWO, removed(2))]
  const { recorded, missed } = await told({ instances, isWhole: true })
  expect(recorded.map(({ at, change: { id, atMs } }) => [at, id, atMs])).toMatchObject([
    [{ instance: ONE }, idIn(ONE), 1],
    [{ instance: TWO }, idIn(TWO), 2],
  ])
  expect(idIn(ONE)).not.toBe(idIn(TWO))
  expect(missed).toEqual([])
})

it('records nothing of a call that only read', async () => {
  const none = await told({ instances: [filesIn(ONE, read)], isWhole: true })
  expect(none).toEqual({ recorded: [], missed: [], why: [] })
})

it('says why a change was not recorded, and that one is missing there', async () => {
  const touches = { instances: [filesIn(ONE, removed())], isWhole: true }
  const refused = await told(touches, { kind: 'refused', reason: 'no-instance' })
  expect(refused).toMatchObject({ why: ['no-instance'], missed: [ONE] })
  const down = await told(touches, { kind: 'unavailable', diagnostic: 'store' })
  expect(down).toMatchObject({ why: ['store'], missed: [ONE] })
})

it('says that one is missing in every instance it was pinned to, of a call that does not tell of all it changed', async () => {
  const { recorded, missed } = await told({
    instances: [filesIn(ONE, removed())],
    isWhole: false,
  })
  expect(recorded).toHaveLength(1)
  expect(missed).toEqual([ONE, TWO])
  expect(await told({ instances: [], isWhole: false })).toMatchObject({
    recorded: [],
    missed: [ONE, TWO],
  })
})

it('keeps the changes for as long as by default where the setting cannot be read', async () => {
  expect(await changeKeepingReader(() => undefined)(tenantA)).toBe(14 * DAY)
  const broken = { bindingOf: () => ({}), read: () => Promise.reject(new Error('down')) }
  expect(await changeKeepingReader(() => broken as never)(tenantA)).toBe(14 * DAY)
})
