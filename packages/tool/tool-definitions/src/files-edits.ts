import { createHash } from 'node:crypto'
import type {
  FileBatchCondition,
  FileBatchOutcome,
  FileIdentity,
  FileSetAsideAt,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { ProgramCallFailure } from '@omne-harness/tool-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import type { Answer } from './program-side.ts'
import type { ExactEdit } from './protocol.ts'
import {
  confirmation,
  diff,
  identityText,
  leftoverNote,
  setAsideNote,
  writeEffectOf,
} from './text.ts'

const REJECTED_KIND: Readonly<Record<string, ProgramCallFailure['kind']>> = {
  unavailable: 'unavailable',
  notAuthorized: 'denied',
  invalidInput: 'invalid',
  effectUnknown: 'unknown',
}

export function facilityFailure(
  result: Exclude<FacilityResult<unknown>, { kind: 'done' }>,
  message: string,
  readOnly = false,
): ProgramCallFailure {
  const kind = result.kind === 'rejected' ? (REJECTED_KIND[result.reason] ?? 'failed') : 'unknown'
  const effect = kind === 'unknown' && !readOnly ? 'unknown' : 'none'
  return { kind, effect, message }
}

type Files = FilesAuthorEnvironment['files']
type Read = FileIdentity & { readonly text: string }
type Prepared = Readonly<{ path: string; identity: FileIdentity; before: string; after: string }>

export async function readComplete(files: Files, path: string): Promise<FacilityResult<Read>> {
  let offset = 0
  let first: FileIdentity | undefined
  let text = ''
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  for (;;) {
    const result = await files.read({ path, offsetBytes: offset })
    if (result.kind !== 'done') return result
    const page = result.value
    if (
      first !== undefined &&
      (first.version !== page.version || first.object.token !== page.object.token)
    )
      return { kind: 'rejected', requestId: result.requestId, reason: 'conflict' }
    first ??= page
    if (!page.eof && page.nextOffsetBytes <= offset)
      return { kind: 'rejected', requestId: result.requestId, reason: 'invalidInput' }
    try {
      text += decoder.decode(page.bytes, { stream: !page.eof })
    } catch {
      return { kind: 'rejected', requestId: result.requestId, reason: 'unsupported' }
    }
    if (page.eof) return { kind: 'done', requestId: result.requestId, value: { ...first, text } }
    offset = page.nextOffsetBytes
  }
}

function findEditRange(
  original: string,
  edit: ExactEdit,
): { start: number; end: number; replacement: string } | { reason: string } {
  const start = original.indexOf(edit.old_text)
  if (start < 0)
    return { reason: `exact-match-required (not-found) old_text=${JSON.stringify(edit.old_text)}` }
  if (original.indexOf(edit.old_text, start + 1) >= 0)
    return {
      reason: `exact-match-required (multiple-matches) old_text=${JSON.stringify(edit.old_text)}`,
    }
  return { start, end: start + edit.old_text.length, replacement: edit.new_text }
}

function applyEdits(
  original: string,
  edits: readonly ExactEdit[],
): { text: string } | { reason: string } {
  const ranges: { start: number; end: number; replacement: string }[] = []
  for (const edit of edits) {
    const found = findEditRange(original, edit)
    if ('reason' in found) return found
    ranges.push(found)
  }
  ranges.sort((a, b) => a.start - b.start)
  for (let index = 1; index < ranges.length; index += 1) {
    const previous = ranges[index - 1]
    const current = ranges[index]
    if (previous !== undefined && current !== undefined && current.start < previous.end)
      return { reason: 'duplicate-or-overlapping-edits' }
  }
  let text = original
  for (const range of ranges.reverse())
    text = text.slice(0, range.start) + range.replacement + text.slice(range.end)
  return { text }
}

async function prepare(
  files: Files,
  edits: readonly ExactEdit[],
): Promise<{ prepared: readonly Prepared[] } | { error: string }> {
  const grouped = new Map<string, ExactEdit[]>()
  for (const edit of edits) {
    const group = grouped.get(edit.path) ?? []
    group.push(edit)
    grouped.set(edit.path, group)
  }
  const prepared: Prepared[] = []
  for (const [path, changes] of grouped) {
    const read = await readComplete(files, path)
    if (read.kind !== 'done')
      return {
        error: `path=${JSON.stringify(path)}\n${confirmation(read, () => '')}\npreflight failed; zero target changes`,
      }
    if (prepared.some(item => item.identity.object.token === read.value.object.token))
      return {
        error: `rejected path=${JSON.stringify(path)} reason=ambiguous-object-paths\npreflight failed; zero target changes`,
      }
    const changed = applyEdits(read.value.text, changes)
    if ('reason' in changed)
      return {
        error: `rejected path=${JSON.stringify(path)} reason=${changed.reason}\npreflight failed; zero target changes`,
      }
    prepared.push({ path, identity: read.value, before: read.value.text, after: changed.text })
  }
  return { prepared }
}
const readBy = (item: Prepared) => ({
  digest: `sha256:${createHash('sha256').update(item.before).digest('hex')}` as const,
})

/** On the condition of the contents read; where those cannot be checked, of the versions they were read at. */
async function commitRead(files: Files, prepared: readonly Prepared[]) {
  const entriesOn = (condition: (item: Prepared) => FileBatchCondition) =>
    prepared.map(item => ({
      path: item.path,
      bytes: new TextEncoder().encode(item.after),
      ...condition(item),
    }))
  const result = await files.commitBatch({
    entries: entriesOn(item => ({ expected: readBy(item) })),
  })
  return result.kind === 'rejected' && result.reason === 'unsupported'
    ? files.commitBatch({
        entries: entriesOn(item => ({ expectedVersion: item.identity.version })),
      })
    : result
}

async function editBatch(
  files: Files,
  prepared: readonly Prepared[],
  plannedDiff: string,
): Promise<Answer> {
  const plannedPaths = prepared.map(item => item.path)
  const result = await commitRead(files, prepared)
  const { kept = [], leftover = [] } = result.kind === 'done' ? result.value : {}
  const aside = [
    ...kept.map(each => setAsideNote(each.kept.id, JSON.stringify(each.path))),
    ...leftover.map(each => leftoverNote(each.kept, JSON.stringify(each.path))),
  ].join('')
  const listed = (each: FileSetAsideAt) => ({ path: each.path, id: each.kept.id })
  const text = `${batchConfirmation(result, plannedPaths)}${aside}\nplanned diff (publication is confirmed only by the range above)\n${plannedDiff}`
  if (result.kind === 'done' && result.value.kind === 'committed')
    return {
      text,
      data: {
        published: result.value.published,
        ...(kept.length > 0 && { set_aside: kept.map(listed) }),
        ...(leftover.length > 0 && { leftover: leftover.map(listed) }),
      },
    }
  const failure =
    result.kind !== 'done'
      ? facilityFailure(result, text)
      : { kind: 'unknown' as const, effect: 'unknown' as const, message: text }
  return { text, failure }
}

async function probeUnknownEdit(
  files: Files,
  item: Prepared,
  result: Extract<FacilityResult<unknown>, { kind: 'unknown' }>,
  plannedDiff: string,
): Promise<Answer> {
  const after = await files.stat({ path: item.path }).catch(() => undefined)
  const unchanged = after?.kind === 'done' && after.value.version === item.identity.version
  const probe = unchanged
    ? `\nobserved_after=unchanged (version=${JSON.stringify(item.identity.version)}; target was not modified)`
    : `\nobserved_after=unverified (re-read ${JSON.stringify(item.path)} with Files read or Files info before retrying)`
  const text = `${confirmation(result, () => '')}${probe}\nplanned diff (not confirmed)\n${plannedDiff}`
  return {
    text,
    failure: { kind: 'unknown', effect: unchanged ? 'none' : 'unknown', message: text },
  }
}

/** On the condition of the content read; where that cannot be checked, of the version it was read at. */
async function replaceRead(files: Files, item: Prepared) {
  const bytes = new TextEncoder().encode(item.after)
  const write = { path: item.path, bytes, mode: 'replace' } as const
  const result = await files.write({ ...write, expected: readBy(item) })
  return result.kind === 'rejected' && result.reason === 'unsupported'
    ? files.write({ ...write, expectedVersion: item.identity.version })
    : result
}

export async function editFiles(
  files: Files,
  edits: readonly ExactEdit[],
  batch: boolean,
): Promise<Answer> {
  const plan = await prepare(files, edits)
  if ('error' in plan)
    return { text: plan.error, failure: { kind: 'failed', effect: 'none', message: plan.error } }
  const plannedDiff = plan.prepared
    .map(item => diff(item.path, item.before, item.after, item.identity.version))
    .join('\n')
  if (batch) return editBatch(files, plan.prepared, plannedDiff)
  const item = plan.prepared[0]!
  const result = await replaceRead(files, item)
  if (result.kind === 'done') {
    const { kept, leftover } = result.value
    const aside = `${kept === undefined ? '' : setAsideNote(kept.id, 'this file')}${leftoverNote(leftover)}`
    const text = `${confirmation(result, value => `path=${JSON.stringify(item.path)} ${identityText(value)} write_effect=${writeEffectOf(value)}`)}${aside}\napplied diff\n${plannedDiff}`
    const { version } = result.value
    const effect = writeEffectOf(result.value)
    return {
      text,
      data: {
        version,
        effect,
        ...(kept && { set_aside: kept.id }),
        ...(leftover && { leftover: leftover.id }),
      },
    }
  }
  if (result.kind === 'unknown') return probeUnknownEdit(files, item, result, plannedDiff)
  const text = `${confirmation(result, () => '')}\nplanned diff (not confirmed)\n${plannedDiff}`
  return { text, failure: facilityFailure(result, text) }
}

function batchConfirmation(
  result: FacilityResult<FileBatchOutcome>,
  plannedPaths: readonly string[],
): string {
  if (result.kind !== 'done') return confirmation(result, () => '')
  const value = result.value
  const status = value.kind === 'committed' ? 'done' : 'unknown'
  const publishedSet = new Set(value.published)
  const unconfirmed = plannedPaths.filter(path => !publishedSet.has(path))
  return `${status} request=${JSON.stringify(result.requestId)}\n${status} batch=${JSON.stringify(value.batch)}\nconfirmed published=${JSON.stringify(value.published)}${value.kind === 'unknown' ? ` unconfirmed=${JSON.stringify(unconfirmed)} reason=${value.reason}\nOriginal batch requires recovery: inspect unconfirmed paths with Files read or Files info before applying remaining edits. Do not resubmit.` : ''}`
}
