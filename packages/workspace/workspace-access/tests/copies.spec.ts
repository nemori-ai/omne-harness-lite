import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { CopyLines, LineNow, WorkspaceCopyFaces } from '@omne-harness/workspace-access'
import {
  relativePath,
  type CopyDetail,
  type CopyStage,
  type InstanceId,
  type LandingId,
  type LandingStanding,
  type LandingTold,
  type LineOfWork,
  type WorkspaceCopies,
  type WorkspaceLanded,
} from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import { TENANT, tenantOf, world, type Name } from './fixtures/world.ts'

const workspaceOf = (text: string): WorkspaceId => {
  const parsed = workspaceCodec.parse(text)
  if (!parsed.ok) throw new Error('fixture workspace')
  return parsed.value
}
const HERE_TEXT = 'wsp_00000000000000000000000001'
const HERE = workspaceOf(HERE_TEXT)
const ELSEWHERE = workspaceOf('wsp_00000000000000000000000002')
const SOURCE = 'wsi_00000000000000000000000001' as InstanceId
const at = { workspace: HERE_TEXT }
const operation = 'op-1'
const cart = relativePath('src/cart.ts')!
const line = (name: string) => name as LineOfWork

const copyOf = (name: string, over: Partial<CopyDetail> = {}): CopyDetail => ({
  copy: `wsi_${name}` as InstanceId,
  workspace: HERE,
  source: SOURCE,
  line: line(`line-${name}`),
  name,
  state: { kind: 'open' },
  why: null,
  directory: `/copies/${name}`,
  changedAtMs: 1,
  tenant: TENANT,
  isOwn: true,
  mayDiscard: true,
  startedAtMs: 0,
  stage: { kind: 'open', why: null, notYet: null },
  broughtBy: [],
  marks: [],
  landed: null,
  ...over,
})
const landingOf = (standing: LandingStanding, over: object = {}): LandingTold =>
  ({
    kind: 'own',
    landing: 'landing-1' as LandingId,
    source: SOURCE,
    position: 3,
    atMs: 5,
    files: { count: 1, first: [cart] },
    isPartly: false,
    standing,
    copy: 'wsi_fee' as InstanceId,
    line: line('line-fee'),
    name: 'fee',
    about: 'a fee',
    checked: { kind: 'no-check' },
    commits: 0,
    aside: [],
    ...over,
  }) as LandingTold
const LANDED: LandingStanding = { kind: 'in', untilMs: 90, couldNot: null }

type Faked = Partial<Omit<WorkspaceCopies<unknown>, 'landed'>>
const never = async (): Promise<never> => {
  throw new Error('not asked for here')
}

function copiesWorld(
  given: Readonly<{ copies?: Faked; landed?: Partial<WorkspaceLanded<unknown>> }>,
  lines: Partial<CopyLines> = {},
) {
  const w = world()
  const looked = async () =>
    ({
      kind: 'read',
      copy: copyOf('fee'),
      changes: [],
      repositories: { count: 0, first: [] },
      places: [],
    }) as const
  const told = async () =>
    ({ kind: 'read', value: { ...landingOf(LANDED), workspace: HERE } }) as const
  const copies = {
    look: looked,
    wasAsked: async () => 'not-done',
    ...given.copies,
    landed: { told, ...given.landed },
  } as unknown as WorkspaceCopyFaces['copies']
  const faces: WorkspaceCopyFaces = {
    copies,
    lines: {
      now: async () => new Map(),
      lineOf: async (_caller, session) => (session === 'gone' ? null : line(`line-${session}`)),
      isIn: async () => true,
      ...lines,
    },
  }
  w.state.faces = { ...w.real, copies: faces }
  return w
}
const running: LineNow = {
  session: 'ses-1',
  dispatchedBy: 'ses-0',
  callId: 'call-0',
  isArchived: false,
  round: { kind: 'running' },
}

const COPY = { ...at, copy: 'wsi_fee' }
const LANDING = { ...at, landing: 'landing-1' }
const EVERY: readonly (readonly [Name, Record<string, unknown>])[] = [
  ['list-copies', at],
  ['look-at-copy', COPY],
  ['discard-copy', { ...COPY, operation }],
  ['query-discard-copy', { ...COPY, operation }],
  ['bring-back-copy', { ...COPY, operation }],
  ['query-bring-back-copy', { ...COPY, operation }],
  ['continue-copy', { ...COPY, operation, session: 's' }],
  ['query-continue-copy', { ...COPY, operation, session: 's' }],
  ['list-landings', { ...at, source: SOURCE }],
  ['read-landing', LANDING],
  ['read-landed-file', { ...LANDING, path: 'a', side: 'after' }],
  ['undo-landing', { ...LANDING, operation }],
  ['query-undo-landing', { ...LANDING, operation }],
  ['redo-landing', { ...LANDING, operation }],
  ['query-redo-landing', { ...LANDING, operation }],
  ['sort-out-landing', { ...LANDING, operation, session: 's' }],
  ['query-sort-out-landing', { ...LANDING, operation, session: 's' }],
]

describe('whoever asks of copies and landings', () => {
  it('is told that they cannot be read now where no copies are laid, not that there are none', async () => {
    const w = world()
    for (const [name, body] of EVERY)
      expect([name, await w.call(name, body)]).toEqual([name, { outcome: 'basis-unavailable' }])
  })

  it('is told neither of one that is of another workspace than was named', async () => {
    const elsewhere = { ...copyOf('fee'), workspace: ELSEWHERE }
    const w = copiesWorld({
      copies: {
        look: async () => ({
          kind: 'read',
          copy: elsewhere,
          changes: [],
          repositories: { count: 0, first: [] },
          places: [],
        }),
      },
      landed: {
        told: async () => ({
          kind: 'read',
          value: { ...landingOf(LANDED), workspace: ELSEWHERE },
        }),
      },
    })
    const recalled = ['query-bring-back-copy', 'query-continue-copy', 'query-discard-copy']
    for (const [name, body] of EVERY.filter(([each]) => !each.startsWith('list-')))
      expect([name, await w.call(name, body)]).toEqual([
        name,
        recalled.includes(name) ? { outcome: 'not-committed', body: {} } : { outcome: 'denied' },
      ])
  })

  it('is told of an answer that was lost that it is not known, and of a read that it cannot be read now', async () => {
    const w = copiesWorld({
      copies: { list: never, discard: never, bringBack: never, continueWith: never },
      landed: { list: never, read: never, readFile: never, move: never, sortOut: never },
    })
    const acts = ['discard-copy', 'bring-back-copy', 'continue-copy', 'undo-landing']
    for (const name of [...acts, 'redo-landing', 'sort-out-landing'] as Name[])
      expect([name, await w.call(name, EVERY.find(([each]) => each === name)![1])]).toEqual([
        name,
        { outcome: 'unknown' },
      ])
    for (const name of ['list-copies', 'list-landings', 'read-landing', 'read-landed-file'])
      expect([name, await w.call(name as Name, EVERY.find(([each]) => each === name)![1])]).toEqual(
        [name, { outcome: 'basis-unavailable' }],
      )
  })
})

describe('the copies of a workspace', () => {
  const listing = (copies: readonly CopyDetail[], lines: ReadonlyMap<LineOfWork, LineNow>) =>
    copiesWorld(
      {
        copies: { list: async () => ({ kind: 'read', copies, support: { kind: 'supported' } }) },
      },
      { now: async () => lines },
    )
  const stagesOf = async (stage: CopyStage, now: LineNow | null) => {
    const lines = new Map(now === null ? [] : [[line('line-fee'), now] as const])
    const answer = await listing([copyOf('fee', { stage })], lines).call('list-copies', at)
    return (answer as { body: { copies: { stage: unknown }[] } }).body.copies[0]!.stage
  }

  it('come with those that are not closed first, page by page', async () => {
    const closed: CopyStage = { kind: 'closed', why: { kind: 'all-landed' }, keptUntilMs: 9 }
    const w = listing(
      [
        copyOf('old', { changedAtMs: 1 }),
        copyOf('gone', { changedAtMs: 9, stage: closed }),
        copyOf('new', { changedAtMs: 5 }),
      ],
      new Map(),
    )
    const page = async (more: object) => {
      const answer = await w.call('list-copies', { ...at, limit: 2, ...more })
      const { copies, next } = (
        answer as { body: { copies: { copy: string }[]; next: string | null } }
      ).body
      return [copies.map(({ copy }) => copy), next]
    }
    expect(await page({})).toEqual([['wsi_new', 'wsi_old'], 'wsi_old'])
    expect(await page({ after: 'wsi_old' })).toEqual([['wsi_gone'], null])
    expect(await w.call('list-copies', { ...at, after: 'wsi_nowhere' })).toMatchObject({
      outcome: 'invalid',
    })
  })

  it('of another tenant are told without a name, a place or a session', async () => {
    const w = listing([copyOf('secret', { isOwn: false })], new Map())
    const text = JSON.stringify(await w.call('list-copies', at))
    expect(text).toContain('another-participant')
    expect(text).not.toMatch(/"secret"|\/copies\/|line-secret/)
  })

  it('stand as their records and the round of their session tell together', async () => {
    const over: LineNow = { ...running, round: { kind: 'over' } }
    const failed: LineNow = { ...running, round: { kind: 'failed', reason: 'no model' } }
    const cancelled: LineNow = { ...running, round: { kind: 'cancelled' } }
    const open: CopyStage = { kind: 'open', why: null, notYet: null }
    const away: CopyStage = { ...open, why: { kind: 'source-away', reason: 'gone' } }
    const sentBack: CopyStage = {
      kind: 'rework',
      why: { kind: 'markers-left', files: { count: 1, first: [cart] } },
      timesSentBack: 1,
      isPartly: false,
    }
    expect(await stagesOf(open, running)).toEqual({ kind: 'working', notYet: null })
    expect(await stagesOf(open, over)).toEqual({ kind: 'done', landed: null })
    expect(await stagesOf(open, failed)).toMatchObject({
      kind: 'stopped',
      why: { kind: 'round-failed', reason: 'no model' },
    })
    expect(await stagesOf(open, cancelled)).toMatchObject({ why: { kind: 'round-cancelled' } })
    expect(await stagesOf(away, over)).toMatchObject({ why: { kind: 'source-away' } })
    expect(await stagesOf(away, running)).toEqual({ kind: 'working', notYet: null })
    expect(await stagesOf(sentBack, running)).toMatchObject({ kind: 'rework', timesSentBack: 1 })
    expect(await stagesOf(sentBack, cancelled)).toMatchObject({ kind: 'stopped' })
    expect(await stagesOf(open, null)).toEqual({ kind: 'working', notYet: null })
  })
})

describe('a copy', () => {
  it('is brought back, or is told why not', async () => {
    const answers = [
      [{ kind: 'open' }, { outcome: 'succeeded', body: {} }],
      [{ kind: 'no-change' }, { outcome: 'no-change', body: {} }],
      [
        { kind: 'refused', reason: 'expired' },
        { outcome: 'invalid', body: { reason: 'expired' } },
      ],
      [
        { kind: 'too-many', most: 8 },
        { outcome: 'limited', body: { what: 'copies', most: 8 } },
      ],
      [
        { kind: 'no-room', missingBytes: 7 },
        { outcome: 'limited', body: { what: 'disk', missingBytes: 7 } },
      ],
      [{ kind: 'conflict' }, { outcome: 'conflict', body: {} }],
      [{ kind: 'not-permitted' }, { outcome: 'denied' }],
      [{ kind: 'unknown' }, { outcome: 'unknown' }],
      [{ kind: 'unavailable', diagnostic: 'x' }, { outcome: 'basis-unavailable' }],
    ] as const
    for (const [answer, outcome] of answers) {
      const w = copiesWorld({ copies: { bringBack: async () => answer } })
      expect(await w.call('bring-back-copy', { ...COPY, operation })).toEqual(outcome)
    }
  })

  it('that was brought back by this very operation is not brought back once more', async () => {
    const w = copiesWorld({ copies: { wasAsked: async () => 'done', bringBack: never } })
    const done = { outcome: 'succeeded', body: {} }
    expect(await w.call('bring-back-copy', { ...COPY, operation })).toEqual(done)
    expect(await w.call('query-bring-back-copy', { ...COPY, operation })).toEqual(done)
  })

  it('goes on in a session that works in it, and in no other', async () => {
    const asked: unknown[] = []
    const continueWith = async (_caller: unknown, ...of: unknown[]) => {
      asked.push(of)
      return { kind: 'done' } as const
    }
    const act = (session: string, isIn = true) =>
      copiesWorld({ copies: { continueWith } }, { isIn: async () => isIn }).call('continue-copy', {
        ...COPY,
        operation,
        session,
      })
    expect(await act('gone')).toEqual({ outcome: 'invalid', body: { reason: 'no-session' } })
    expect(await act('new', false)).toEqual({
      outcome: 'invalid',
      body: { reason: 'not-in-copy' },
    })
    expect(asked).toEqual([])
    expect(await act('new')).toEqual({ outcome: 'succeeded', body: {} })
    expect(asked).toEqual([['wsi_fee', 'line-new', operation]])
  })

  it('that is discarded tells what of it stays in the source and until when it can be had back', async () => {
    const keptUntilMs = 40
    const closed = copyOf('fee', { state: { kind: 'closed', keptUntilMs } as never })
    const w = copiesWorld({
      copies: {
        discard: async () => ({
          kind: 'closed',
          copy: closed,
          inSource: { count: 1, first: [cart] },
        }),
      },
    })
    expect(await w.call('discard-copy', { ...COPY, operation })).toEqual({
      outcome: 'succeeded',
      body: { inSource: { count: 1, first: ['src/cart.ts'] }, keptUntilMs },
    })
  })
})

describe('what landed', () => {
  it('is told as it stands, with the session that takes it out by hand', async () => {
    const entangled: LandingStanding = {
      kind: 'entangled',
      toward: 'out',
      with: [{ kind: 'named', landing: 'landing-2' as LandingId, name: 'tax' }],
      places: [{ path: cart, lines: [4], putAside: null }],
      why: null,
      moved: { count: 0, first: [] },
      sorting: { kind: 'asked', line: line('line-fee') },
    }
    const sortingBy = async (now: LineNow) => {
      const w = copiesWorld(
        {
          landed: {
            list: async () => ({ kind: 'read', landings: [landingOf(entangled)], next: null }),
          },
        },
        { now: async () => new Map([[line('line-fee'), now]]) },
      )
      const answer = await w.call('list-landings', { ...at, source: SOURCE })
      type Told = { body: { landings: { standing: { sorting: unknown } }[] } }
      return (answer as Told).body.landings[0]!.standing.sorting
    }
    expect(await sortingBy(running)).toEqual({ kind: 'asked', session: 'ses-1' })
    expect(await sortingBy({ ...running, isArchived: true })).toEqual({ kind: 'nobody' })
  })

  it('is out with the files it had made that were not in their place, where there are any', async () => {
    const out = { kind: 'out', atMs: 3, untilMs: 90, couldNot: null } as const
    const left = { count: 1, first: [cart] }
    const landings = [landingOf({ ...out, notThere: left }), landingOf(out)]
    const w = copiesWorld({
      landed: { list: async () => ({ kind: 'read', landings, next: null }) },
    })
    expect(await w.call('list-landings', { ...at, source: SOURCE })).toMatchObject({
      body: {
        landings: [
          { standing: { kind: 'out', atMs: 3, untilMs: 90, notThere: left } },
          { standing: { kind: 'out', atMs: 3, untilMs: 90 } },
        ],
      },
    })
  })

  it('is taken out and in again by a person, each told apart from one that cannot be', async () => {
    const asked: unknown[] = []
    const kinds = ['accepted', 'no-change', 'going', 'entangled', 'kept-no-more', 'conflict']
    const outcomes: unknown[] = []
    for (const kind of kinds) {
      const w = copiesWorld({
        landed: {
          move: async (_caller, of) => {
            asked.push(of)
            return { kind } as never
          },
        },
      })
      outcomes.push(await w.call('undo-landing', { ...LANDING, operation }))
      await w.call('redo-landing', { ...LANDING, operation })
    }
    expect(outcomes).toEqual([
      { outcome: 'succeeded', body: {} },
      { outcome: 'no-change', body: {} },
      { outcome: 'invalid', body: { reason: 'going' } },
      { outcome: 'invalid', body: { reason: 'entangled' } },
      { outcome: 'invalid', body: { reason: 'kept-no-more' } },
      { outcome: 'conflict', body: {} },
    ])
    expect(asked.slice(0, 2)).toEqual([
      { operation, landing: 'landing-1', toward: 'out', by: null },
      { operation, landing: 'landing-1', toward: 'in', by: null },
    ])
  })
})

it('a workspace that copies keep from being destroyed names them, and none of another tenant', async () => {
  const w = world()
  const copies = [
    { copy: 'wsi_fee' as InstanceId, name: 'fee' },
    { copy: 'wsi_other' as InstanceId, name: null },
  ]
  w.state.faces = {
    ...w.real,
    governance: {
      ...w.real.governance,
      destroy: async () => ({ kind: 'not-performed', reason: 'copies-open' as never, copies }),
    },
  }
  expect(await w.call('destroy', { ...at, operation })).toEqual({
    outcome: 'invalid',
    body: { reason: 'copies-open', copies },
  })
})

it('whoever watches is told of a change by one frame, and is let in as whoever may look', async () => {
  const context = { messageId: 'm-1', revision: 5, signal: new AbortController().signal }
  const open = { tenant: tenantOf(TENANT), workspace: HERE_TEXT }
  const watch = async (mayLook: boolean | 'unavailable' | null) => {
    const w = mayLook === null ? world() : copiesWorld({ copies: { mayLook: async () => mayLook } })
    return w.contribution.observations['observe-copies'](
      { ...context, principal: {} as never },
      open,
    )
  }
  expect(await watch(null)).toEqual({ outcome: 'basis-unavailable' })
  expect(await watch('unavailable')).toEqual({ outcome: 'basis-unavailable' })
  expect(await watch(false)).toEqual({ outcome: 'denied' })
})
