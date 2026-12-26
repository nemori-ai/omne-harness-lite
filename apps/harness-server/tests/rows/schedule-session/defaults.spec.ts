import { workspaceCodec } from '@omne-harness/legal-identity'
import { sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { placedIn } from '../../../src/rows/schedule-session/calls.ts'
import {
  keptBeside,
  reachOf,
  savedModesOf,
  savedResourceOf,
  sessionReachOf,
} from '../../../src/rows/schedule-session/defaults.ts'
import { scheduleSessionSide } from '../../../src/rows/schedule/session-side.ts'
import { tenantText } from '../../../src/entry/tenant-scope.ts'
import { fixtureTenant } from '../../entry/support.ts'

const environment = { owner: 'o', name: 'local', revision: '3', digest: 'sha256:e' }
const minted = workspaceCodec.parse(`wsp_${'a'.repeat(26)}`)
if (!minted.ok) throw new Error('fixture workspace')
const WORKSPACE = minted.value
const text = (workspaceCodec.encode(WORKSPACE) as { value: string }).value
const emptied = { creation: { workspace: null, workspaceAttachment: null, emptied: true } }
const created = (workspace: unknown, workspaceAttachment: unknown) =>
  ({ creation: { workspace, workspaceAttachment } }) as never
const AT_REST = { lifecycle: 'active', run: { kind: 'none' }, pending: [], frozen: null }

describe('what a schedule saves of the session a tool call is in', () => {
  it('saves the modes with the environment by the name and revision of its adoption', () => {
    expect(
      savedModesOf({ permission: 'auto_permission', environment, collaboration: 'auto-drive' }),
    ).toEqual({
      permission: 'auto_permission',
      environmentAdoptionRef: 'local@3',
      collaboration: 'auto-drive',
    })
  })

  it('saves the workspace the session stands at with its attachment, and none for a session at none', () => {
    expect(savedResourceOf(created(null, null))).toEqual({ workspace: null })
    expect(savedResourceOf(emptied as never)).toEqual({ workspace: null, emptied: true })
    expect(savedResourceOf(created(WORKSPACE, { instance: 'i-1', basis: 'b-1' }))).toEqual({
      workspace: { workspaceRef: text, instanceRef: 'i-1', basisRef: 'b-1' },
    })
  })

  it('saves the DRB a session selects in place of a workspace, as it was created or as it changed since', () => {
    const drb = { drb: 'drb_1', basis: 'basis-1' }
    const selects = { creation: { workspace: null, workspaceAttachment: null, drb } } as never
    const moved = {
      creation: { workspace: WORKSPACE, workspaceAttachment: { instance: 'i-1', basis: 'b-1' } },
      changes: [{ kind: 'workspace', value: null, workspaceAttachment: null, drb }],
    } as never
    expect([savedResourceOf(selects), savedResourceOf(moved)]).toEqual([
      { workspace: null, drbRef: 'drb_1' },
      { workspace: null, drbRef: 'drb_1' },
    ])
  })

  it('takes the last change of workspace over what the session was created with', () => {
    const changed = {
      creation: { workspace: null, workspaceAttachment: null },
      changes: [
        {
          kind: 'workspace',
          value: WORKSPACE,
          workspaceAttachment: { instance: 'i-2', basis: 'b-2' },
        },
      ],
    } as never
    expect(savedResourceOf(changed)).toEqual({
      workspace: { workspaceRef: text, instanceRef: 'i-2', basisRef: 'b-2' },
    })
  })
})

it('a session reaches every file only while it selects nothing: one whose workspaces were all taken away reaches what it has, which is none', () => {
  const at = { instance: 'i-1', basis: 'b-1' }
  const drb = { creation: { workspace: null, workspaceAttachment: null, drb: { drb: 'drb_1' } } }
  const reaches = [created(null, null), emptied, created(WORKSPACE, at), drb].map(work =>
    reachOf(work as never),
  )
  expect(reaches).toEqual(['every-file', 'attached', 'attached', 'attached'])
})

it('what a schedule leaves to a session reaches what that session does; where it cannot be read, that is not known', async () => {
  const works: Record<string, unknown> = {
    narrow: {
      ok: { ...(created(WORKSPACE, { instance: 'i-1', basis: 'b-1' }) as object), ...AT_REST },
    },
    wide: { ok: { ...(created(null, null) as object), ...AT_REST } },
    away: { failure: { kind: 'unavailable' } },
    never: { failure: { kind: 'denied' } },
  }
  const forSession = async ({ session }: { session: string }) =>
    session === 'never' ? works[session] : { ok: session }
  const readWork = async ({ session }: { session: string }) => works[session]
  const principals = { forSession }
  const ctx = {
    [sessionWorkPrincipalsKey]: principals,
    get: (key: unknown) => (key === sessionWorkPrincipalsKey ? principals : undefined),
    intercept: () => ({ get: () => ({ work: { readWork } }) }),
  } as never
  const reached = async (session: string) => [
    session,
    await sessionReachOf(ctx, tenantText(fixtureTenant('a')), session),
  ]
  expect(Object.fromEntries(await Promise.all(Object.keys(works).map(reached)))).toEqual({
    narrow: 'attached',
    wide: 'every-file',
    away: 'unknown',
    never: 'absent',
  })
})

describe('the workspace a Job saved, as Session takes it', () => {
  it('reads the saved text back into the same workspace and attachment; none stays none', () => {
    expect(placedIn(null)).toBeNull()
    expect(placedIn({ workspaceRef: text, instanceRef: 'i-1', basisRef: 'b-1' })).toEqual({
      workspace: WORKSPACE,
      attachment: { instance: 'i-1', basis: 'b-1' },
    })
  })

  it('has nothing to hand on when the saved text names no workspace', () => {
    expect(placedIn({ workspaceRef: 'nowhere', instanceRef: 'i', basisRef: 'b' })).toBeUndefined()
  })
})

describe('the marks a schedule keeps, brought to what the session that changes it carries now', () => {
  const kept = (mark: string, more: object = {}) => JSON.stringify({ mark, name: 'ref', ...more })
  it('has each mark once, as the session has it, and those the session does not carry as they were', () => {
    const now = [
      { mark: 'drb_1/m1#1', name: 'ref', allows: ['/ref/in'] },
      { mark: 'drb_1/m2#1', name: 'new' },
    ]
    const before = [kept('drb_1/m1#1'), kept('drb_0/m1#1')]
    expect(keptBeside(before, now)).toEqual([
      kept('drb_0/m1#1'),
      ...now.map(each => JSON.stringify(each)),
    ])
    expect(keptBeside(before, [])).toEqual(before)
  })
})

describe('what the row that knows Session mounts for the entrances', () => {
  it('is one holder for a tree, absent until that row mounts it', () => {
    const root = {}
    const ctx = { root } as never
    const side = scheduleSessionSide(ctx)
    expect(side).toEqual({ ofSession: null, ofDefinition: null, marks: null, reach: null })
    expect(scheduleSessionSide({ root } as never)).toBe(side)
    expect(scheduleSessionSide({ root: {} } as never)).not.toBe(side)
  })
})
