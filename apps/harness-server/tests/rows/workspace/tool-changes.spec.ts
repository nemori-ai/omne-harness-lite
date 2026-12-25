import { expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  workspaceCodec,
} from '@omne-harness/legal-identity'
import type { ToolCallId, ToolFileTouch } from '@omne-harness/tool-contract'
import type { ChangeRecorded, MadeChange } from '@omne-harness/workspace-contract'
import { changeKeepingReader } from '../../../src/rows/workspace/change-keeping.ts'
import { recordToolChange } from '../../../src/rows/workspace/tool-changes.ts'

const organization = organizationCodec.parse(`org_${'1'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok) throw new Error('fixture identity did not parse')
const tenantA = tenant(organization.value, account.value)

const DAY = 24 * 60 * 60 * 1_000
const call = 'call-1' as ToolCallId
const digest = `sha256:${'a'.repeat(64)}` as const
const workspace = workspaceCodec.parse('wsp_00000000000000000000000001')

async function told(
  files: readonly ToolFileTouch[],
  answer: ChangeRecorded = { kind: 'recorded', position: 1 },
  isWhole = true,
) {
  const recorded: { at: unknown; change: MadeChange }[] = []
  const missed: unknown[] = []
  const why = await recordToolChange(
    {
      async record(_, at, change) {
        recorded.push({ at, change })
        return answer
      },
      missed: async (_, at) => void missed.push([at, recorded.length]),
    },
    { principal: 'someone', tenant: tenantA, call },
    {
      workspace: 'wsp_00000000000000000000000001',
      instance: 'wsi_00000000000000000000000001',
      files,
    },
    { isWhole },
  )
  return { recorded, missed, why }
}

it('records what a call changed in its instance, by the call and under who made it', async () => {
  const stamp = null
  const lines = { places: [], more: 1 }
  const { recorded, why } = await told([
    { kind: 'read', atMs: 1, path: 'a', version: digest, stamp },
    { kind: 'written', atMs: 1, path: 'a', before: 'absent', version: digest, stamp, lines },
    { kind: 'moved', atMs: 1, from: 'a', path: 'b', isDirectory: false, stamp },
    { kind: 'removed', atMs: 1, path: 'c', isDirectory: true, before: null },
  ])
  expect(why).toBeNull()
  expect(recorded).toEqual([
    {
      at: {
        workspace: workspace.ok ? workspace.value : null,
        instance: 'wsi_00000000000000000000000001',
      },
      change: {
        id: 'call:call-1',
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

it('records nothing of a call that only read, and says why a change was not recorded', async () => {
  const read = await told([{ kind: 'read', atMs: 1, path: 'a', version: null, stamp: null }])
  expect(read).toEqual({ recorded: [], missed: [], why: null })
  const removed = { kind: 'removed', atMs: 1, path: 'c', isDirectory: false, before: null } as const
  const refused = await told([removed], { kind: 'refused', reason: 'no-instance' })
  expect(refused.why).toBe('no-instance')
  const down = await told([removed], { kind: 'unavailable', diagnostic: 'store' })
  expect(down.why).toBe('store')
})

it('leaves a place empty after what it records of a call that changed more than it tells', async () => {
  const removed = { kind: 'removed', atMs: 1, path: 'c', isDirectory: false, before: null } as const
  const { recorded, missed } = await told([removed], undefined, false)
  expect(recorded).toHaveLength(1)
  expect(missed).toEqual([[recorded[0]?.at, 1]])
  const read = { kind: 'read', atMs: 1, path: 'a', version: null, stamp: null } as const
  expect(await told([read], undefined, false)).toMatchObject({ recorded: [], missed: [[{}, 0]] })
})

it('keeps the changes for as long as by default where the setting cannot be read', async () => {
  expect(await changeKeepingReader(() => undefined)(tenantA)).toBe(14 * DAY)
  const broken = { bindingOf: () => ({}), read: () => Promise.reject(new Error('down')) }
  expect(await changeKeepingReader(() => broken as never)(tenantA)).toBe(14 * DAY)
})
