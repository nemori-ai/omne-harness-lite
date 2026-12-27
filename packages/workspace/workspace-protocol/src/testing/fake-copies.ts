import type {
  WorkspaceCopyBody,
  WorkspaceCopyLookedBody,
  WorkspaceCopyMarkBody,
  WorkspaceCopyStageBody,
  WorkspaceFilesNamedBody,
  WorkspaceLandingBody,
  WorkspaceLandingReadBody,
  WorkspaceLandingStandingBody,
  WorkspaceOwnCopyBody,
  WorkspaceOwnLandingBody,
} from '../copy-shapes.ts'
import {
  carried,
  type Answers,
  type AnswerOf,
  type AskedOf,
  type CopyCalls,
  type CopyOperationName,
} from './answering.ts'
import { createObserving } from './observing.ts'

export const KEPT_COPY_MS = 14 * 86_400_000
export const KEPT_LANDING_MS = 30 * 86_400_000
const PAGE = 50
const NAMED = 20
const NOTHING: WorkspaceFilesNamedBody = { count: 0, first: [] }

type Look = Omit<WorkspaceCopyLookedBody, 'copy'>
type Entangled = Extract<WorkspaceLandingStandingBody, { kind: 'entangled' }>
/** A file before and after, as text or as bytes; null where there is none. */
export type SideOfFile = string | Uint8Array | null
type Files = Readonly<Record<string, readonly [before: SideOfFile, after: SideOfFile]>>
type Held = {
  row: WorkspaceLandingBody
  files: Files
  settled: WorkspaceLandingReadBody['settled']
}
type AnyAnswer = Readonly<{ outcome: string }>

const named = (paths: readonly string[]): WorkspaceFilesNamedBody => ({
  count: paths.length,
  first: paths.slice(0, NAMED),
})
const NOTHING_LEFT: Look = {
  left: { kind: 'read', count: 0, files: [] },
  repositories: NOTHING,
  places: [],
}
const succeeded = <const B>(body: B) => ({ outcome: 'succeeded', body }) as const
const unchanged = <const B>(body: B) => ({ outcome: 'no-change', body }) as const
const invalid = <const R extends string>(reason: R) =>
  ({ outcome: 'invalid', body: { reason } }) as const
const NOT_COMMITTED = { outcome: 'not-committed', body: {} } as const
const CONFLICT = { outcome: 'conflict', body: {} } as const
const DENIED = { outcome: 'denied' } as const
const isClosed = ({ stage }: WorkspaceCopyBody) =>
  (typeof stage === 'string' ? stage : stage.kind) === 'closed'
const closedLast = (one: WorkspaceCopyBody, other: WorkspaceCopyBody) =>
  Number(isClosed(one)) - Number(isClosed(other)) || other.changedAtMs - one.changedAtMs

export type FakeCopiesOptions = Readonly<{
  workspace?: string
  source?: string
  now?: () => number
  moves?: 'at-once' | 'held'
}>

export type FakeCopies = ReturnType<typeof fakeCopies>

function createWorld({
  workspace = 'wsp_1',
  source = 'wsi_1',
  now = () => 1_800_000_000_000,
}: FakeCopiesOptions) {
  const copies = new Map<string, WorkspaceCopyBody>()
  const looks = new Map<string, Look>()
  const landings: Held[] = []
  const observing = createObserving()
  const own = (id: string): WorkspaceOwnCopyBody => {
    const copy = copies.get(id)
    if (copy?.kind !== 'own') throw new TypeError(`${id} is no copy of one's own here`)
    return copy
  }
  const held = (id: string): Held => {
    const found = landings.find(({ row }) => row.landing === id)
    if (found === undefined) throw new TypeError(`${id} is no landing here`)
    return found
  }
  const put = (copy: WorkspaceCopyBody) => {
    copies.set(copy.copy, copy)
    observing.tell(copy.source)
  }
  const change = (id: string, to: Partial<WorkspaceOwnCopyBody>) =>
    put({ ...own(id), changedAtMs: now(), ...to })
  const isOut = (landing: string) => held(landing).row.standing.kind === 'out'

  function stand(id: string, standing: WorkspaceLandingStandingBody) {
    const landing = held(id)
    landing.row = { ...landing.row, standing }
    for (const copy of copies.values()) {
      if (copy.kind !== 'own' || !('landed' in copy.stage)) continue
      if (copy.stage.landed?.landing !== id) continue
      copies.set(copy.copy, {
        ...copy,
        stage: { ...copy.stage, landed: { landing: id, isOut: isOut(id) } },
      })
    }
    observing.tell(landing.row.source)
  }

  return {
    workspace,
    source,
    now,
    copies,
    looks,
    landings,
    observing,
    own,
    held,
    put,
    change,
    stand,
  }
}
type World = ReturnType<typeof createWorld>

function tellingOf(world: World) {
  const { source, now, copies, looks, landings, observing, own, put, change, held } = world
  let minted = 0
  const mint = (kind: string) => `${kind}_${(minted += 1)}`
  const marked = (id: string, mark: WorkspaceCopyMarkBody) => [...own(id).marks, mark]

  return {
    copy(given: Readonly<{ name: string }> & Partial<WorkspaceOwnCopyBody>): string {
      const id = given.copy ?? mint('wsc')
      put({
        kind: 'own',
        copy: id,
        source,
        startedAtMs: now(),
        changedAtMs: now(),
        directory: `/copies/${id}`,
        stage: { kind: 'working', notYet: null },
        session: { session: `ses_${id}`, dispatchedBy: 'ses_1', callId: null, isArchived: false },
        marks: [],
        ...given,
      })
      return id
    },
    copyOfAnother(
      given: Partial<Extract<WorkspaceCopyBody, { kind: 'another-participant' }>> = {},
    ): string {
      const id = given.copy ?? mint('wsc')
      const at = { startedAtMs: now(), changedAtMs: now(), keptUntilMs: null, mayDiscard: false }
      put({ kind: 'another-participant', copy: id, source, stage: 'working', ...at, ...given })
      return id
    },
    change,
    stage: (id: string, stage: WorkspaceCopyStageBody) => change(id, { stage }),
    /** The new of the source comes into the copy; what clashes is told of and stays as it was. */
    took: (
      id: string,
      came: Omit<Extract<WorkspaceCopyMarkBody, { kind: 'took' }>, 'kind' | 'atMs'>,
    ) => change(id, { marks: marked(id, { kind: 'took', atMs: now(), ...came }) }),
    sentBack: (
      id: string,
      why: Extract<WorkspaceCopyStageBody, { kind: 'rework' }>['why'],
      places: Look['places'] = [],
    ) => {
      const { stage } = own(id)
      looks.set(id, { ...(looks.get(id) ?? NOTHING_LEFT), places })
      const timesSentBack = (stage.kind === 'rework' ? stage.timesSentBack : 0) + 1
      change(id, {
        stage: { kind: 'rework', why, timesSentBack, isPartly: false },
        marks: marked(id, { kind: 'sent-back', atMs: now(), why: why.kind }),
      })
    },
    look: (id: string, look: Partial<Look>) =>
      void looks.set(id, { ...(looks.get(id) ?? NOTHING_LEFT), ...look }),
    land(
      id: string,
      files: Files,
      given: Partial<WorkspaceOwnLandingBody> & Partial<Pick<Held, 'settled'>> = {},
    ): string {
      const { settled = [], ...row } = given
      const { name, source: into } = own(id)
      const landing = row.landing ?? mint('lnd')
      const atMs = now()
      landings.unshift({
        settled,
        files,
        row: {
          kind: 'own',
          landing,
          source: into,
          copy: id,
          name,
          about: '',
          atMs,
          files: named(Object.keys(files)),
          isPartly: false,
          checked: { kind: 'no-check' },
          commits: 0,
          aside: [],
          standing: { kind: 'in', untilMs: atMs + KEPT_LANDING_MS },
          ...row,
        },
      })
      looks.set(id, NOTHING_LEFT)
      change(id, {
        stage: { kind: 'done', landed: { landing, isOut: false } },
        marks: marked(id, { kind: 'landed', atMs, landing }),
      })
      return landing
    },
    landingOfAnother(files: Files): string {
      const landing = mint('lnd')
      const atMs = now()
      const standing = { kind: 'in', untilMs: atMs + KEPT_LANDING_MS } as const
      const what = { files: named(Object.keys(files)), isPartly: false, mayUndo: false }
      const row = { kind: 'another-participant', landing, source, atMs, standing, ...what } as const
      landings.unshift({ files, settled: [], row: { ...row, checked: 'passed' } })
      observing.tell(source)
      return landing
    },
    copies: () => [...copies.values()],
    landings: () => landings.map(({ row }) => row),
    standing: (landing: string) => held(landing).row.standing,
  }
}

function readsOf(world: World, support: () => AnswerOf<'list-copies'> & { outcome: 'succeeded' }) {
  const { copies, looks, landings } = world
  const landing = (id: string) => landings.find(({ row }) => row.landing === id)

  return {
    'list-copies': ({ source, after, limit = PAGE }) => {
      const all = [...copies.values()]
        .filter(copy => source === undefined || copy.source === source)
        .toSorted(closedLast)
      const from = after === undefined ? 0 : all.findIndex(({ copy }) => copy === after) + 1
      const page = all.slice(from, from + limit)
      const next = from + limit < all.length ? (page.at(-1)?.copy ?? null) : null
      return succeeded({ ...support().body, copies: page, next })
    },
    'look-at-copy': ({ copy: id }) => {
      const copy = copies.get(id)
      return copy === undefined ? DENIED : succeeded({ copy, ...(looks.get(id) ?? NOTHING_LEFT) })
    },
    'list-landings': ({ source, after = 0, limit = PAGE }) => {
      const all = landings.map(({ row }) => row).filter(row => row.source === source)
      const next = after + limit < all.length ? after + limit : null
      return succeeded({ landings: all.slice(after, after + limit), next })
    },
    'read-landing': ({ landing: id }) => {
      const found = landing(id)
      if (found === undefined) return DENIED
      const files = Object.entries(found.files).map(([path, [before, after]]) => ({
        path,
        how:
          before === null
            ? ('added' as const)
            : after === null
              ? ('removed' as const)
              : ('changed' as const),
      }))
      const { row, settled } = found
      return succeeded({ landing: row, count: files.length, files, settled })
    },
    'read-landed-file': ({ landing: id, path, side, from = 0, limit = Infinity }) => {
      const found = landing(id)
      if (found === undefined) return DENIED
      const sides = found.files[path]
      if (sides === undefined) return { outcome: 'not-found', body: { what: 'path' } }
      const content = sides[side === 'before' ? 0 : 1]
      if (content === null) return succeeded({ kind: 'absent' })
      const all = typeof content === 'string' ? new TextEncoder().encode(content) : content
      const part = all.slice(from, from + limit)
      const version = `${id}:${side}:${path}`
      return succeeded({ kind: 'file', version, bytes: all.length, from, part })
    },
  } satisfies Partial<Answers>
}

/** The commits, each by the name its caller gave it: asked again it answers what it answered. */
function commitsOf(world: World, moves: 'at-once' | 'held') {
  const { copies, change, stand, now } = world
  const done = new Map<string, Readonly<{ asked: string; answer: AnyAnswer }>>()
  const going = new Map<string, WorkspaceLandingStandingBody>()
  const hanging = new Map<string, Omit<Entangled, 'kind' | 'toward'>>()
  const away = new Map<string, readonly string[]>()

  function notThere(id: string) {
    const first = away.get(id)
    return first === undefined ? {} : { notThere: { count: first.length, first: [...first] } }
  }

  function move(id: string, toward: 'out' | 'in') {
    const landing = world.landings.find(({ row }) => row.landing === id)
    if (landing === undefined) return DENIED
    if (landing.row.kind !== 'own' && !landing.row.mayUndo) return DENIED
    const { standing } = landing.row
    if (standing.kind === toward) return unchanged({})
    const isSorted = standing.kind === 'entangled' && standing.sorting.kind === 'sorted'
    if (standing.kind === 'going' || (standing.kind === 'entangled' && !isSorted))
      return invalid(standing.kind)
    if (isSorted) hanging.delete(id)
    const { untilMs } =
      standing.kind === 'entangled' ? { untilMs: now() + KEPT_LANDING_MS } : standing
    if (untilMs === null || untilMs <= now()) return invalid('kept-no-more')
    const knot = hanging.get(id)
    const end: WorkspaceLandingStandingBody =
      knot !== undefined
        ? { kind: 'entangled', toward, ...knot }
        : toward === 'out'
          ? { kind: 'out', atMs: now(), untilMs, ...notThere(id) }
          : { kind: 'in', untilMs }
    stand(id, moves === 'held' ? { kind: 'going', toward, waitsFor: null } : end)
    if (moves === 'held') going.set(id, end)
    return succeeded({})
  }

  const commits = {
    'undo-landing': ({ landing }) => move(landing, 'out'),
    'redo-landing': ({ landing }) => move(landing, 'in'),
    'sort-out-landing': ({ landing: id, session }) => {
      const standing = world.landings.find(({ row }) => row.landing === id)?.row.standing
      if (standing === undefined) return DENIED
      if (standing.kind !== 'entangled') return invalid('not-entangled')
      stand(id, { ...standing, sorting: { kind: 'asked', session } })
      return succeeded({})
    },
    'discard-copy': ({ copy: id }) => {
      const copy = copies.get(id)
      if (copy === undefined) return DENIED
      if (copy.kind !== 'own') {
        const keptUntilMs = copy.keptUntilMs ?? now() + KEPT_COPY_MS
        world.put({ ...copy, stage: 'closed', keptUntilMs })
        return succeeded({ inSource: null, keptUntilMs })
      }
      const { stage } = copy
      if (stage.kind === 'closed')
        return unchanged({ inSource: null, keptUntilMs: stage.keptUntilMs })
      if (stage.kind === 'writing') return invalid('being-written')
      if (stage.kind === 'rework' && stage.isPartly) return invalid('partly-in-source')
      const keptUntilMs = now() + KEPT_COPY_MS
      const landed = 'landed' in stage ? stage.landed : null
      const as = { why: 'discarded', repositoriesNotKept: null } as const
      change(id, { stage: { kind: 'closed', as, landed, keptUntilMs } })
      return succeeded({ inSource: null, keptUntilMs })
    },
    'bring-back-copy': ({ copy: id }) => {
      const copy = copies.get(id)
      if (copy === undefined) return DENIED
      if (copy.kind !== 'own') {
        world.put({ ...copy, stage: 'done', keptUntilMs: null })
        return succeeded({})
      }
      const { stage } = copy
      if (stage.kind !== 'closed') return unchanged({})
      if (stage.keptUntilMs <= now()) return invalid('expired')
      change(id, { stage: { kind: 'done', landed: stage.landed } })
      return succeeded({})
    },
    'continue-copy': ({ copy: id, session }) => {
      const copy = copies.get(id)
      if (copy?.kind !== 'own') return DENIED
      if (copy.stage.kind === 'closed') return invalid('closed')
      change(id, {
        stage: { kind: 'working', notYet: null },
        session: { session, dispatchedBy: null, callId: null, isArchived: false },
      })
      return succeeded({})
    },
  } satisfies Partial<Answers>
  type Commit = keyof typeof commits

  const once =
    <K extends Commit>(name: K) =>
    (asked: AskedOf<K>): AnswerOf<K> => {
      const key = JSON.stringify([name, asked.operation])
      const said = JSON.stringify(asked)
      const known = done.get(key)
      if (known !== undefined)
        return (known.asked === said ? known.answer : CONFLICT) as AnswerOf<K>
      const answer = (commits[name] as (asked: AskedOf<K>) => AnswerOf<K>)(asked)
      if (answer.outcome === 'succeeded' || answer.outcome === 'no-change')
        done.set(key, { asked: said, answer })
      return answer
    }
  const recalled =
    <K extends Commit>(name: K) =>
    ({ operation }: Readonly<{ operation: string }>) => {
      const known = done.get(JSON.stringify([name, operation]))
      return known === undefined
        ? NOT_COMMITTED
        : { ...known.answer, outcome: 'succeeded' as const }
    }

  return {
    answers: {
      'undo-landing': once('undo-landing'),
      'redo-landing': once('redo-landing'),
      'sort-out-landing': once('sort-out-landing'),
      'discard-copy': once('discard-copy'),
      'bring-back-copy': once('bring-back-copy'),
      'continue-copy': once('continue-copy'),
      'query-undo-landing': recalled('undo-landing'),
      'query-redo-landing': recalled('redo-landing'),
      'query-sort-out-landing': recalled('sort-out-landing'),
      'query-discard-copy': recalled('discard-copy'),
      'query-bring-back-copy': recalled('bring-back-copy'),
      'query-continue-copy': recalled('continue-copy'),
    } as Omit<Answers, 'list-copies' | 'look-at-copy' | 'list-landings' | `read-${string}`>,
    /** What came later hangs together with this one, so that its next move ends with somebody who sorts it out. */
    entangle: (landing: string, knot: Omit<Entangled, 'kind' | 'toward'>) =>
      void hanging.set(landing, knot),
    renamedSince: (landing: string, ...paths: readonly string[]) => void away.set(landing, paths),
    settle() {
      for (const [id, end] of going) stand(id, end)
      going.clear()
    },
    stand,
  }
}

/** Copies of one workspace and what landed of them, kept in memory and answered as `workspace/v1` answers. With `moves` held, what is undone or done again is so once `settle` is called. */
export function fakeCopies(options: FakeCopiesOptions = {}) {
  const world = createWorld(options)
  const { observing, workspace } = world
  let support: Extract<AnswerOf<'list-copies'>, { outcome: 'succeeded' }>['body']['support'] = {
    kind: 'supported',
  }
  const telling = tellingOf(world)
  const { answers, ...ends } = commitsOf(world, options.moves ?? 'at-once')
  const reading = readsOf(world, () => succeeded({ copies: [], next: null, support }))
  const all = { ...reading, ...answers } as unknown as Answers
  const next = new Map<CopyOperationName, AnyAnswer[]>()
  const asked: Readonly<{ operation: CopyOperationName; body: unknown }>[] = []
  let isOffline = false

  const calls = Object.fromEntries(
    (Object.keys(all) as CopyOperationName[]).map(name => [
      name,
      async (body: AskedOf<CopyOperationName>) => {
        asked.push({ operation: name, body })
        await Promise.resolve()
        if (isOffline) return { outcome: 'unavailable' }
        const forced = next.get(name)?.shift()
        if (forced !== undefined) return carried(name, forced)
        if (body.workspace !== workspace) return DENIED
        const answer = all[name] as (body: AskedOf<CopyOperationName>) => AnyAnswer
        return carried(name, answer(body))
      },
    ]),
  ) as unknown as CopyCalls

  return {
    calls,
    observe: { 'observe-copies': observing.observe },
    observers: observing.observers,
    tell: observing.tell,
    asked,
    now: world.now,
    ...telling,
    ...ends,
    supports: (now: typeof support) => {
      support = now
      observing.tell()
    },
    /** The next time it is asked it answers this, and nothing is done. */
    answers: <K extends CopyOperationName>(name: K, answer: AnswerOf<K>) =>
      void next.set(name, [...(next.get(name) ?? []), answer]),
    offline(now: boolean) {
      isOffline = now
      if (now) observing.end({ kind: 'uncertain' })
    },
  }
}
