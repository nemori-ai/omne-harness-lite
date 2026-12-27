import {
  inWords,
  type CheckpointChange,
  type ClashMet,
  type CopyDetail,
  type CopyLooked,
  type CopyWhy,
  type FilesNamed,
  type LandedThere,
  type LandingRead,
  type LandingStop,
  type LandingTold,
  type LineOfWork,
  type Piece,
  type Rework,
} from '@omne-harness/workspace-contract'
import type {
  WorkspaceCopyBody,
  WorkspaceCopyClashBody,
  WorkspaceCopyLookedBody,
  WorkspaceCopyMarkBody,
  WorkspaceCopyReworkBody,
  WorkspaceCopyStageBody,
  WorkspaceCopyStopBody,
  WorkspaceLandingBody,
  WorkspaceLandingReadBody,
  WorkspaceLandingStandingBody,
  WorkspaceWhoseBody,
} from '@omne-harness/workspace-protocol'
import type { LineNow } from './ports.ts'

const filesOf = ({ count, first }: FilesNamed) => ({ count, first: [...first] })
const whoseOf = (by: readonly LandedThere[]): WorkspaceWhoseBody[] => by.map(each => ({ ...each }))
const pieceOf = ({ line, lines, more }: Piece) => ({ line, lines: [...lines], more })
const changesOf = (changes: readonly CheckpointChange[]) => ({
  count: changes.length,
  files: changes.map(change =>
    change.kind === 'renamed'
      ? { how: 'renamed' as const, from: change.from, path: change.path }
      : { how: change.kind, path: change.path },
  ),
})

const clashOf = ({ path, kind, lines, with: by, inCopy }: ClashMet): WorkspaceCopyClashBody => ({
  path,
  how: kind,
  lines: (lines ?? []).map(({ right }) => right.start + 1),
  with: whoseOf(by),
  inCopy,
})

function reworkOf(why: Rework): WorkspaceCopyReworkBody {
  switch (why.kind) {
    case 'clashing':
      return { kind: 'clashing', count: why.count, clashes: why.clashes.map(clashOf) }
    case 'markers-left':
    case 'still-changing':
      return { kind: why.kind, files: filesOf(why.files) }
    case 'brought-in':
      return { kind: 'brought-in', files: filesOf(why.files), by: whoseOf(why.by) }
    case 'unchecked':
    case 'settings-unreadable':
      return { ...why, reason: inWords(why.reason) }
    default:
      return why
  }
}

function stopOf(why: LandingStop): WorkspaceCopyStopBody {
  switch (why.kind) {
    case 'cannot-write':
    case 'copy-cannot-take':
      return { kind: why.kind, count: why.count, files: why.files.map(file => ({ ...file })) }
    case 'given-up':
      return { kind: 'given-up', rework: reworkOf(why.rework) }
    case 'source-gone':
    case 'source-away':
    case 'copy-gone':
    case 'copy-away':
    case 'unsupported':
      return { kind: why.kind, reason: inWords(why.reason) }
    default:
      return why
  }
}

type Closed = Extract<WorkspaceCopyStageBody, { kind: 'closed' }>
function closedAs(why: CopyWhy): Closed['as'] {
  if (why.kind === 'all-landed') return { why: 'all-landed' }
  if (why.kind === 'not-built') return { why: 'not-built', reason: inWords(why.reason) }
  const kept = why.kind === 'discarded' ? why.repositoriesNotKept : undefined
  return { why: 'discarded', repositoriesNotKept: kept === undefined ? null : filesOf(kept) }
}

/** A round that failed or was stopped keeps what it did in the copy, whatever that was in the middle of. */
function roundStop(now: LineNow | null): WorkspaceCopyStopBody | null {
  if (now?.round.kind === 'failed') return { kind: 'round-failed', reason: now.round.reason }
  return now?.round.kind === 'cancelled' ? { kind: 'round-cancelled' } : null
}

function stageOf({ stage, landed }: CopyDetail, now: LineNow | null): WorkspaceCopyStageBody {
  const isRunning = now === null || now.round.kind === 'running'
  const working = { kind: 'working', notYet: null } as const
  switch (stage.kind) {
    case 'open': {
      const { why, notYet } = stage
      if (isRunning) return { kind: 'working', notYet }
      const stop = why === null ? roundStop(now) : stopOf(why)
      if (stop !== null) return { kind: 'stopped', why: stop, isPartly: false }
      return notYet === null ? { kind: 'done', landed } : { kind: 'working', notYet }
    }
    case 'rework': {
      const stop = isRunning ? null : roundStop(now)
      if (stop !== null) return { kind: 'stopped', why: stop, isPartly: stage.isPartly }
      return { ...stage, why: reworkOf(stage.why) }
    }
    case 'unfinished':
      return isRunning && now !== null
        ? working
        : { kind: 'stopped', why: stopOf(stage.why), isPartly: true }
    case 'closed':
      return { kind: 'closed', as: closedAs(stage.why), landed, keptUntilMs: stage.keptUntilMs }
    default:
      return stage
  }
}

const markOf = (mark: CopyDetail['marks'][number]): WorkspaceCopyMarkBody =>
  mark.kind === 'took'
    ? {
        kind: 'took',
        atMs: mark.atMs,
        files: filesOf(mark.files),
        by: whoseOf(mark.by),
        notTaken: mark.notTaken.map(clashOf),
      }
    : mark

export type LinesNow = ReadonlyMap<LineOfWork, LineNow>

export function copyBody(detail: CopyDetail, lines: LinesNow): WorkspaceCopyBody {
  const { copy, source, startedAtMs, changedAtMs, name, directory, line, marks } = detail
  const of = { copy, source, startedAtMs, changedAtMs }
  if (!detail.isOwn) {
    // How the work of another tenant goes on is not looked up, so it is told by its records alone.
    const stage = stageOf(detail, null)
    const keptUntilMs = stage.kind === 'closed' ? stage.keptUntilMs : null
    const { mayDiscard } = detail
    return { kind: 'another-participant', ...of, stage: stage.kind, keptUntilMs, mayDiscard }
  }
  const now = lines.get(line) ?? null
  return {
    kind: 'own',
    ...of,
    name,
    directory,
    stage: stageOf(detail, now),
    session:
      now === null
        ? null
        : {
            session: now.session,
            dispatchedBy: now.dispatchedBy,
            callId: now.callId,
            isArchived: now.isArchived,
          },
    marks: marks.map(markOf),
  }
}

export function lookedBody(
  looked: Extract<CopyLooked, { kind: 'read' }>,
  lines: LinesNow,
): WorkspaceCopyLookedBody {
  const { copy, changes, repositories, places } = looked
  return {
    copy: copyBody(copy, lines),
    left:
      'unread' in changes
        ? { kind: 'unread', reason: inWords(changes.unread) }
        : { kind: 'read', ...changesOf(changes) },
    repositories: filesOf(repositories),
    places: places.map(({ path, kind, with: by, inCopy, sides }) => ({
      path,
      how: kind,
      with: whoseOf(by),
      inCopy,
      sides: sides && { own: pieceOf(sides.own), theirs: pieceOf(sides.theirs) },
    })),
  }
}

type Sorting = Extract<WorkspaceLandingStandingBody, { kind: 'entangled' }>['sorting']
function sortingOf(
  sorting: Extract<LandingTold['standing'], { kind: 'entangled' }>['sorting'],
  lines: LinesNow,
): Sorting {
  if (sorting.kind === 'nobody') return { kind: 'nobody' }
  const now = lines.get(sorting.line)
  // Nobody is at it any more once that session is archived.
  if (sorting.kind === 'asked' && now?.isArchived === true) return { kind: 'nobody' }
  const session = now?.session ?? sorting.line
  if (sorting.kind === 'asked') return { kind: 'asked', session }
  return sorting.kind === 'sorted'
    ? { kind: 'sorted', session, atMs: sorting.atMs, landing: sorting.landing }
    : { kind: 'not-sorted', session, reason: sorting.reason }
}

function couldNotOf({
  couldNot,
}: Pick<Extract<LandingTold['standing'], { kind: 'in' }>, 'couldNot'>) {
  if (couldNot === null) return {}
  const { toward, atMs, why } = couldNot
  return { couldNot: { toward, atMs, why: stopOf(why) } }
}

function standingOf(
  standing: LandingTold['standing'],
  lines: LinesNow,
): WorkspaceLandingStandingBody {
  switch (standing.kind) {
    case 'in':
      return { kind: 'in', untilMs: standing.untilMs, ...couldNotOf(standing) }
    case 'out': {
      const { atMs, untilMs, notThere } = standing
      const left = notThere === undefined ? {} : { notThere: filesOf(notThere) }
      return { kind: 'out', atMs, untilMs, ...couldNotOf(standing), ...left }
    }
    case 'going':
      return standing
    case 'entangled': {
      const { toward, places, moved, isUnseen, sorting, with: by } = standing
      return {
        kind: 'entangled',
        toward,
        with: whoseOf(by),
        places: places.map(({ path, lines: at }) => ({ path, lines: [...at] })),
        moved: filesOf(moved),
        ...(isUnseen === true && { isUnseen }),
        sorting: sortingOf(sorting, lines),
      }
    }
  }
}

export function landingBody(told: LandingTold, lines: LinesNow): WorkspaceLandingBody {
  const { landing, source, atMs, isPartly } = told
  const standing = standingOf(told.standing, lines)
  const of = { landing, source, atMs, files: filesOf(told.files), isPartly, standing }
  if (told.kind === 'another-participant')
    return { kind: told.kind, ...of, checked: told.checked, mayUndo: told.mayUndo }
  const { copy, name, about, checked, commits, aside } = told
  return {
    kind: 'own',
    ...of,
    copy: copy ?? '',
    name,
    about,
    checked,
    commits,
    aside: aside.map(({ path, kept }) => ({ path, overwritten: kept })),
  }
}

export const landingReadBody = (
  { landing, changes, settled }: LandingRead,
  lines: LinesNow,
): WorkspaceLandingReadBody => ({
  landing: landingBody(landing, lines),
  ...(changes === null ? { count: landing.files.count, files: [] } : changesOf(changes)),
  settled: settled.map(({ path, with: by, now }) => ({
    path,
    with: whoseOf(by),
    now: pieceOf(now),
  })),
})
