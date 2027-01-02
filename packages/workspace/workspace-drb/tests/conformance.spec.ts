import type { Asker } from '@omne-harness/drb-contract'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import type { InstanceId } from '@omne-harness/workspace-contract'
import { createWorkspaceKind } from '@omne-harness/workspace-drb'
import { describe, it } from 'vitest'
import { ASKER, INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

async function subject(): Promise<KindSubject> {
  const { attachable } = workspaceWorld()
  const files = { read: ROOT, write: ROOT }
  const place = async () => ({ kind: 'read', value: { directory: ROOT, files } }) as const
  const now = () => '2026-12-02T09:00:00.000Z'
  const brought = async () => null
  const locate = async (asker: Asker, path: string) => {
    const value = { workspace: 'ws-1', instance: INSTANCE as InstanceId, directory: null }
    return {
      kind: 'read',
      value: asker.principal === 'p1' && path === ROOT ? value : null,
    } as const
  }
  return {
    kind: createWorkspaceKind({
      now,
      place,
      brought,
      locate,
      verify: async (asker, at) =>
        asker.principal === 'p1' && at.workspace === 'ws-1'
          ? attachable(ROOT)
          : { kind: 'not-permitted' },
    }),
    blind: createWorkspaceKind({
      now,
      place,
      brought,
      locate,
      verify: async () => ({ kind: 'unavailable', diagnostic: 'the workspace row is not there' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: ROLE,
    found: member({ instance: INSTANCE }),
    absent: member({ instance: INSTANCE }, 'ws-9'),
    written: { kind: 'workspace', identity: ROOT },
    queryOnly: member({ instance: INSTANCE }),
    partial: {
      find: ['next'],
      list: ['next'],
      read: ['next_offset_bytes', 'eof'],
      versions: ['next'],
    },
  }
}

describe('workspace answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
