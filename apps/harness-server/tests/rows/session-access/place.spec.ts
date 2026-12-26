import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { DrbTargetCheck, WorkspaceTargetCheck } from '@omne-harness/session-access'
import type { SessionPlace } from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import { checkedPlace, checkedPlaceWith } from '../../../src/rows/session-access/place.ts'

const ASKING = { principal: 'member', tenant: 'tenant' as never }
const NOWHERE: SessionPlace = { workspace: null, workspaceAttachment: null }
const WORKSPACE = testingWorkspace('wsp_00000000000000000000000001')
const IN_WORKSPACE: SessionPlace = {
  workspace: WORKSPACE,
  workspaceAttachment: { instance: 'wsi_1', basis: 'then' },
}
const IN_DRB: SessionPlace = { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@1' } }
const basis = { owner: 'owner', record: 'r', revision: '1', digest: 'sha256:0' }
const SHOP = { workspace: 'wsp_1', instance: 'wsi_1', name: 'shop', writable: true }
const ATTACHABLE: WorkspaceTargetCheck = {
  kind: 'attachable',
  directory: '/srv/shop',
  attachment: { instance: 'wsi_1', basis: 'now' },
  attached: SHOP,
  basis,
}
const SELECTABLE: DrbTargetCheck = {
  kind: 'selectable',
  selected: { drb: 'drb_1', basis: 'in-use@2' },
  attached: [SHOP],
  directory: '/srv/shop',
  basis,
}

function owners(workspace: WorkspaceTargetCheck | null, drb: DrbTargetCheck | null) {
  const asked: unknown[] = []
  const answering = <T>(answer: T | null) =>
    answer === null
      ? undefined
      : {
          check: async (input: unknown) => {
            asked.push(input)
            return answer
          },
        }
  return {
    asked,
    targets: { workspaces: () => answering(workspace), drbs: () => answering(drb) },
  }
}

describe('whether a new session can be made at a place now', () => {
  it('asks the owner of what is selected, once, and takes the evidence it gives now', async () => {
    const drb = owners(null, SELECTABLE)
    expect(await checkedPlaceWith(drb.targets, ASKING, IN_DRB)).toEqual({
      kind: 'read',
      value: {
        kind: 'usable',
        place: { ...NOWHERE, drb: { drb: 'drb_1', basis: 'in-use@2' }, attached: [SHOP] },
      },
    })
    expect(drb.asked).toEqual([{ ...ASKING, drb: 'drb_1' }])
    const workspace = owners(ATTACHABLE, null)
    expect(await checkedPlaceWith(workspace.targets, ASKING, IN_WORKSPACE)).toEqual({
      kind: 'read',
      value: {
        kind: 'usable',
        place: {
          workspace: WORKSPACE,
          workspaceAttachment: { instance: 'wsi_1', basis: 'now' },
          attached: [SHOP],
        },
      },
    })
    expect(workspace.asked).toEqual([{ ...ASKING, workspace: WORKSPACE, instance: 'wsi_1' }])
  })

  it.each([NOWHERE, { ...NOWHERE, emptied: true } as const])(
    'can always be made where nothing is selected, asked of nobody, and stays out of reach of files where all was taken away: %o',
    async place => {
      const { targets, asked } = owners(null, null)
      expect(await checkedPlaceWith(targets, ASKING, place)).toEqual({
        kind: 'read',
        value: { kind: 'usable', place },
      })
      expect(asked).toEqual([])
    },
  )

  it.each([
    [
      IN_WORKSPACE,
      'not-permitted',
      'the workspace instance wsi_1: it is not there, or this tenant may not use it',
    ],
    [
      IN_WORKSPACE,
      'instance-unavailable',
      'the workspace instance wsi_1: its directory is not available',
    ],
    [IN_DRB, 'not-permitted', 'the DRB drb_1: it is not there, or this tenant may not use it'],
    [IN_DRB, 'not-in-use', 'the DRB drb_1: it was released'],
  ] as const)(
    'cannot be made at %o once its owner refuses it as %s',
    async (place, reason, detail) => {
      const refused = { kind: 'refused', reason } as never
      const { targets } = owners(refused, refused)
      expect(await checkedPlaceWith(targets, ASKING, place)).toEqual({
        kind: 'read',
        value: { kind: 'unusable', detail },
      })
    },
  )

  it.each([IN_WORKSPACE, IN_DRB])(
    'is not known while the owner is absent or cannot tell: %o',
    async place => {
      const unable = { kind: 'unavailable' } as const
      for (const { targets } of [owners(null, null), owners(unable, unable)])
        expect(await checkedPlaceWith(targets, ASKING, place)).toEqual({ kind: 'unavailable' })
    },
  )

  it('takes along the marks the session it is made from carries, and is not known while they cannot be told', async () => {
    const mark = { mark: 'drb_00000001/m1#1', name: 'ref' }
    const at = (held?: unknown) => {
      const directory = held === undefined ? undefined : { held: async () => held }
      const ctx = { get: () => directory } as unknown as Context
      return checkedPlace(ctx, ASKING, NOWHERE, {} as never)
    }
    const usable = (place: SessionPlace) => ({ kind: 'read', value: { kind: 'usable', place } })
    expect(await at({ kind: 'read', value: [mark] })).toEqual(
      usable({ ...NOWHERE, carried: [mark] as never }),
    )
    expect(await at({ kind: 'read', value: [] })).toEqual(usable(NOWHERE))
    for (const untold of [undefined, { kind: 'unavailable', diagnostic: 'DRB is away' }])
      expect(await at(untold)).toEqual({ kind: 'unavailable' })
  })
})
