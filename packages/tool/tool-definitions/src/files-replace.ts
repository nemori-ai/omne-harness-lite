import type {
  FileKeptRef,
  FileWriteResult,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { SeenFiles } from './seen-files.ts'
import {
  asideNote,
  caughtNote,
  fileFailure,
  namedPath,
  outside,
  type FileAsk,
} from './files-failures.ts'
import { changedText, readNow, shownNow, standingOf, type Now, type Standing } from './files-now.ts'
import type { Failed } from './program-side.ts'
import {
  caughtAsideNote,
  identityText,
  leftoverNote,
  setAsideNote,
  UNGUARDED,
  writeEffectOf,
  type Done,
  type Undone,
} from './text.ts'

const COMPARED_BYTES = 4 * 1024 * 1024

type Written = Awaited<ReturnType<FileAsk['files']['write']>>
export type Attempt = Readonly<{ result: Written; isGuarded: boolean }> | Readonly<{ kind: 'met' }>

/** On the condition of the content it is judged by; where the disk cannot check that at the write, looked at once more just before. */
export async function writeOver(
  { files, path }: FileAsk,
  { now, bytes, look }: Readonly<{ now: Now; bytes: Uint8Array; look: SeenFiles['look'] }>,
): Promise<Attempt> {
  const write = { path, bytes, mode: 'replace' } as const
  const { digest } = now
  const result = await files.write({ ...write, expected: { digest } })
  if (result.kind !== 'rejected' || result.reason !== 'unsupported')
    return { result, isGuarded: true }
  const again = await readNow({ path }, look, 0)
  if ('kind' in again && again.kind === 'moved') return { kind: 'met' }
  if ('kind' in again) return { result: again.result, isGuarded: false }
  if (again.digest !== digest) return { kind: 'met' }
  const { version } = again.identity
  return { result: await files.write({ ...write, expectedVersion: version }), isGuarded: false }
}

/** Another program wrote to the file between the look and the write. What it wrote into the new text is told in the end. */
export function metIn(attempt: Attempt): readonly FileKeptRef[] | null {
  if ('kind' in attempt) return []
  const { result } = attempt
  if (result.kind !== 'rejected' || result.reason !== 'conflict') return null
  return 'kept' in result && result.kept !== undefined ? [result.kept] : []
}

export const changedSinceRead = ({ path, directory }: FileAsk): string =>
  `${namedPath(path, directory)} changed after this session last read or wrote it`

export function onTopNote(ask: FileAsk, standing: Standing): string {
  if (standing.kind !== 'changed') return ''
  const which =
    standing.lines === null
      ? 'which lines is not known here, so read it again before you rely on the rest of it'
      : `what had changed, by its lines just before this change: ${changedText(standing.lines)}`
  return `\nchanged_since_read=true ${changedSinceRead(ask)}; this change was made on top of that, and nothing of it is lost; ${which}.`
}

export type Put = Readonly<{
  done: Done<FileWriteResult>
  /** What there is to tell beside the confirmation, for the model and for a program. */
  note: string
  data: object
}>

export function putOf(
  done: Done<FileWriteResult>,
  told: Readonly<{
    ask: FileAsk
    standing: Standing
    isGuarded: boolean
    caught: readonly FileKeptRef[]
  }>,
): Put {
  const { ask, standing, isGuarded, caught } = told
  const { version, kept, leftover } = done.value
  const aside = [...caught, ...(kept === undefined ? [] : [kept])].map(({ id }) => id)
  const note = [
    ...caught.map(({ id }) => caughtAsideNote(id)),
    kept === undefined ? '' : setAsideNote(kept.id, 'this file'),
    leftoverNote(leftover),
    isGuarded ? '' : UNGUARDED,
    onTopNote(ask, standing),
  ].join('')
  const data = {
    version,
    effect: writeEffectOf(done.value),
    ...(aside.length > 0 && { set_aside: aside.join(', ') }),
    ...(leftover && { leftover: leftover.id }),
    ...(!isGuarded && { unguarded: true }),
    ...(standing.kind === 'changed' && { changed_since_read: true }),
  }
  return { done, note, data }
}

export const receiptOf = ({ done }: Put, header: string): string =>
  `${header} ${identityText(done.value)} write_effect=${writeEffectOf(done.value)}`

export async function writeFailure(
  result: Exclude<Written, FacilityResult<unknown> & { kind: 'done' }>,
  ask: FileAsk,
  now: Now,
): Promise<CallFailure> {
  if (result.kind === 'unknown') {
    const after = await ask.files.stat({ path: ask.path }).catch(() => undefined)
    if (after?.kind === 'done' && after.value.version === now.identity.version) {
      const what = `the write of ${namedPath(ask.path, ask.directory)} gave no clear answer, but the file is still at the version it had${asideNote(result)}`
      return { kind: 'fault', what, effect: 'none' }
    }
  }
  return fileFailure(result, { ...ask, expectedVersion: now.identity.version })
}

export const withCaught = <F extends CallFailure>(failure: F, caught: readonly FileKeptRef[]): F =>
  'why' in failure
    ? { ...failure, why: `${failure.why}${caught.map(caughtNote).join('')}` }
    : failure

const isUnclear = (result: Undone) => result.kind === 'unknown' || result.reason === 'effectUnknown'

/** Nothing was written yet: an answer that is not clear leaves nothing unknown. */
export const notRead = (result: Undone, ask: FileAsk): Promise<CallFailure> =>
  fileFailure(result, isUnclear(result) ? { ...ask, act: 'read' } : ask)

/** Every time it was judged, it had changed again by the time it was to be written. */
export function keptChanging(
  names: string,
  attempts: number,
  caught: readonly FileKeptRef[],
): CallFailure {
  const why = `something else is writing to ${names} at this moment: in ${String(attempts)} tries it changed each time before it could be written`
  return withCaught({ kind: 'busy', why, again: 'later' }, caught)
}

const LOSES = 'and writing all of it anew would lose'
type Refusal = Readonly<{ why: CallFailure; isAll: boolean }>
function refusalOfWhole(ask: FileAsk, now: Now, standing: Standing): Refusal | null {
  if (standing.kind === 'same' || (standing.kind === 'not-known' && now.sizeBytes === 0))
    return null
  const name = namedPath(ask.path, ask.directory)
  const { version } = now.identity
  const why =
    standing.kind === 'not-known'
      ? `there is no record here that this session has read all of ${name}, ${LOSES} what is in it`
      : ask.expectedVersion === undefined
        ? `${changedSinceRead(ask)}, ${LOSES} that change`
        : `${name} is not at version ${JSON.stringify(ask.expectedVersion)} any more, ${LOSES} what changed`
  const shown = shownNow(now, standing)
  const go = `To replace all of it knowingly, send the call again with expected_version=${JSON.stringify(version)}`
  const read = shown.isMore ? 'Files read' : null
  return { why: { kind: 'stale', why, now: `${shown.text}\n${go}`, read }, isAll: shown.isAll }
}

/** Replaces all of a file, unless that would put away what the caller has not seen. */
export async function replaceWhole(
  ask: FileAsk,
  bytes: Uint8Array,
  seen: SeenFiles,
): Promise<Put | Failed> {
  const caught: FileKeptRef[] = []
  for (let left = seen.attempts; left > 0; left -= 1) {
    const now = await readNow(ask, seen.look, COMPARED_BYTES)
    if ('kind' in now && now.kind === 'moved') continue
    if ('kind' in now) return { failure: await notRead(now.result, ask) }
    const standing = await standingOf(now, ask, seen)
    const refused = refusalOfWhole(ask, now, standing)
    if (refused !== null) {
      const beyond = outside(ask)
      if (beyond !== undefined) return { failure: beyond }
      if (refused.isAll) seen.shown(ask.path)
      return { failure: withCaught(refused.why, caught) }
    }
    const attempt = await writeOver(ask, { now, bytes, look: seen.look })
    const met = metIn(attempt)
    if (met !== null) {
      caught.push(...met)
      continue
    }
    if ('kind' in attempt) continue
    const { result, isGuarded } = attempt
    return result.kind === 'done'
      ? putOf(result, { ask, standing, isGuarded, caught })
      : { failure: withCaught(await writeFailure(result, ask, now), caught) }
  }
  return {
    failure: keptChanging(namedPath(ask.path, ask.directory), seen.attempts, caught),
  }
}
