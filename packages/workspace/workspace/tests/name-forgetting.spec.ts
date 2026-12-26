import { forgetting } from '@omne-harness/workspace'
import { fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import type { InstanceId, OperationId } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'

const WORKSPACE = fakeWorkspaceId(1)
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const asked = { operation: 'op' as OperationId, workspace: WORKSPACE, instance: INSTANCE }

it.each([
  [
    { kind: 'done', value: null, changed: true },
    [{ workspace: WORKSPACE }, { instance: INSTANCE }],
  ],
  [{ kind: 'not-permitted' }, []],
  [{ kind: 'conflict' }, []],
  [{ kind: 'unavailable', diagnostic: 'store' }, []],
])('names are let go of when it was done, not when it was asked for: %o', async (answer, gone) => {
  const forgotten: unknown[] = []
  const answers = async () => answer as never
  const { governance, instances } = forgetting(
    { forget: each => void forgotten.push(each) },
    { governance: { destroy: answers } as never, instances: { dissociate: answers } as never },
  )
  expect(await governance.destroy(fakeAccess(1), asked)).toBe(answer)
  expect(await instances.dissociate(fakeAccess(1), asked)).toBe(answer)
  expect(forgotten).toEqual(gone)
})
