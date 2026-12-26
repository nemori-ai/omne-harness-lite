import { createHash } from 'node:crypto'
import type {
  FileBatchCondition,
  FileBatchOutcome,
  FileIdentity,
  FileSetAsideAt,
} from '@omne-harness/execution-environment-contract'
import { given, type CallFailure, type CallProblem } from '@omne-harness/tool-contract/provider'
import { asideNote, fileFailure, namedPath, outside, type FileAsk } from './files-failures.ts'
import { pathSaid } from './files-paths.ts'
import type { Answer, Failed } from './program-side.ts'
import type { ExactEdit } from './protocol.ts'
import {
  confirmation,
  diff,
  identityText,
  leftoverNote,
  setAsideNote,
  writeEffectOf,
  UNGUARDED,
  type Done,
} from './text.ts'

type Reach = Pick<FileAsk, 'files' | 'directory' | 'scope'>
type Read = FileIdentity & { readonly text: string }
type Placed = Readonly<{ edit: ExactEdit; at: string }>
type Prepared = Readonly<{ path: string; identity: FileIdentity; before: string; after: string }>

const TEXT_ONLY = 'write it whole with write, or, with Shell among your tools, change it there'

export async function readComplete(ask: FileAsk): Promise<Read | Failed> {
  const { files, path, directory } = ask
  let offset = 0
  let first: FileIdentity | undefined
  let text = ''
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  for (;;) {
    const result = await files.read({ path, offsetBytes: offset })
    if (result.kind !== 'done') return { failure: await fileFailure(result, ask) }
    const page = result.value
    const moved =
      first !== undefined &&
      (first.version !== page.version || first.object.token !== page.object.token)
    if (moved || (!page.eof && page.nextOffsetBytes <= offset)) {
      const why = `${namedPath(path, directory)} changed while it was read`
      return { failure: { kind: 'busy', why, again: 'now' } }
    }
    first ??= page
    try {
      text += decoder.decode(page.bytes, { stream: !page.eof })
    } catch {
      const why = `${namedPath(path, directory)} is not UTF-8 text, and an edit works on text only`
      return { failure: { kind: 'closed', why, instead: TEXT_ONLY } }
    }
    if (page.eof) return { ...first, text }
    offset = page.nextOffsetBytes
  }
}

const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length
const LINES_TOLD = 5
const LINE_SHOWN = 120

function sharedStart(one: string, other: string): number {
  let length = 0
  while (length < one.length && one[length] === other[length]) length += 1
  return length
}

/** The line of the file the wanted text most likely meant: it begins alike for at least half of its first line. */
function nearestLine(original: string, wanted: string): string {
  const first = (wanted.split('\n').find(line => line.trim() !== '') ?? '').trim()
  let best = { line: 0, text: '', alike: Math.max(4, first.length / 2) }
  for (const [index, line] of original.split('\n').entries()) {
    const text = line.trim()
    const alike = sharedStart(first, text)
    if (alike >= best.alike && (alike > best.alike || best.line === 0))
      best = { line: index + 1, text, alike }
  }
  return best.line === 0
    ? ''
    : `; the line most like it is ${String(best.line)}: ${given(best.text.slice(0, LINE_SHOWN))}`
}

const problem = ({ edit, at }: Placed, takes: string): CallProblem => ({
  at: `${at}old_text`,
  got: given(edit.old_text),
  takes,
})

type Range = Readonly<{ placed: Placed; start: number; end: number }>
function rangeOf(original: string, placed: Placed, name: string): Range | CallProblem {
  const wanted = placed.edit.old_text
  const starts: number[] = []
  for (let at = original.indexOf(wanted); at >= 0; at = original.indexOf(wanted, at + 1))
    starts.push(at)
  const [start, again] = starts
  if (start === undefined)
    return problem(
      placed,
      `it does not stand in ${name}, letter for letter${nearestLine(original, wanted)}`,
    )
  if (again === undefined) return { placed, start, end: start + wanted.length }
  const lines = starts.slice(0, LINES_TOLD).map(at => String(lineAt(original, at)))
  const more = starts.length > LINES_TOLD ? ' and more' : ''
  return problem(
    placed,
    `it stands ${String(starts.length)} times in ${name}, at lines ${lines.join(', ')}${more}; take in a line around it, so that it stands there once`,
  )
}

function applyEdits(
  original: string,
  edits: readonly Placed[],
  name: string,
): Readonly<{ text: string }> | readonly CallProblem[] {
  const found = edits.map(edit => rangeOf(original, edit, name))
  const problems = found.filter(one => 'takes' in one)
  if (problems.length > 0) return problems
  const ranges = found.filter(one => 'placed' in one).sort((a, b) => a.start - b.start)
  const overlaps = ranges.flatMap((range, index) => {
    const before = ranges[index - 1]
    return before !== undefined && range.start < before.end
      ? [
          problem(
            range.placed,
            `it overlaps ${before.placed.at}old_text in ${name}; put both changes into one edit`,
          ),
        ]
      : []
  })
  if (overlaps.length > 0) return overlaps
  let text = original
  for (const { placed, start, end } of ranges.reverse())
    text = text.slice(0, start) + placed.edit.new_text + text.slice(end)
  return { text }
}

async function prepare(
  reach: Reach,
  edits: readonly Placed[],
): Promise<Readonly<{ prepared: readonly Prepared[] }> | Failed> {
  const grouped = Map.groupBy(edits, ({ edit }) => edit.path)
  const prepared: Prepared[] = []
  const problems: CallProblem[] = []
  for (const [path, changes] of grouped) {
    const read = await readComplete({ ...reach, act: 'read', path })
    if ('failure' in read) return read
    const twin = prepared.find(item => item.identity.object.token === read.object.token)
    if (twin !== undefined) {
      const why = `${JSON.stringify(path)} and ${JSON.stringify(twin.path)} are one file under two paths`
      return {
        failure: { kind: 'closed', why, instead: 'name the file by one path in every edit' },
      }
    }
    const changed = applyEdits(read.text, changes, namedPath(path, reach.directory))
    if ('text' in changed)
      prepared.push({ path, identity: read, before: read.text, after: changed.text })
    else problems.push(...changed)
  }
  const [first, ...rest] = problems
  return first === undefined
    ? { prepared }
    : { failure: { kind: 'invalid', problems: [first, ...rest] } }
}

const quoted = (paths: readonly string[]) =>
  paths.length === 0 ? 'none' : paths.map(path => JSON.stringify(path)).join(', ')

const asideOf = ({ path, kept }: FileSetAsideAt) => `${JSON.stringify(path)} as ${kept.id}`

function unsettled(value: FileBatchOutcome, planned: readonly string[]): CallFailure {
  const open = planned.filter(path => !value.published.includes(path))
  const aside = [
    ...(value.kept ?? []).map(each => `what another program wrote to ${asideOf(each)}`),
    ...(value.leftover ?? []).map(each => `what an earlier change left beside ${asideOf(each)}`),
  ]
  const kept = aside.length === 0 ? '' : `; set aside: ${aside.join(', ')}`
  return {
    kind: 'unknown',
    what: `every file was changed (changed: ${quoted(value.published)}; not confirmed: ${quoted(open)}${kept})`,
    look: 'Files info on each file that is not confirmed',
  }
}

const readBy = (item: Prepared) => ({
  digest: `sha256:${createHash('sha256').update(item.before).digest('hex')}` as const,
})

/** On the condition of the contents read; where those cannot be checked, of the versions they were read at. */
async function commitRead(files: Reach['files'], prepared: readonly Prepared[]) {
  const entriesOn = (condition: (item: Prepared) => FileBatchCondition) =>
    prepared.map(item => ({
      path: item.path,
      bytes: new TextEncoder().encode(item.after),
      ...condition(item),
    }))
  const result = await files.commitBatch({
    entries: entriesOn(item => ({ expected: readBy(item) })),
  })
  if (result.kind !== 'rejected' || result.reason !== 'unsupported')
    return { result, isGuarded: true }
  const entries = entriesOn(item => ({ expectedVersion: item.identity.version }))
  return { result: await files.commitBatch({ entries }), isGuarded: false }
}

const listed = (each: FileSetAsideAt) => ({ path: each.path, id: each.kept.id })

async function editBatch(
  reach: Reach,
  prepared: readonly Prepared[],
  applied: string,
): Promise<Answer> {
  const [first] = prepared
  if (first === undefined) throw new Error('a batch holds at least one file')
  const planned = prepared.map(item => item.path)
  const { result, isGuarded } = await commitRead(reach.files, prepared)
  if (result.kind !== 'done') return { failure: await batchFailure(result, reach, prepared, first) }
  if (result.value.kind !== 'committed') return { failure: unsettled(result.value, planned) }
  const { published, kept = [], leftover = [] } = result.value
  const aside = [
    ...kept.map(each => setAsideNote(each.kept.id, JSON.stringify(each.path))),
    ...leftover.map(each => leftoverNote(each.kept, JSON.stringify(each.path))),
    ...(isGuarded ? [] : [UNGUARDED]),
  ].join('')
  return {
    text: `${batchConfirmation(result)}${aside}\n${applied}`,
    data: {
      published,
      ...(kept.length > 0 && { set_aside: kept.map(listed) }),
      ...(leftover.length > 0 && { leftover: leftover.map(listed) }),
      ...(!isGuarded && { unguarded: true }),
    },
  }
}

/** The facility names no file when it refuses a batch: the one that is not as it was read is the one told. */
async function batchFailure(
  result: Parameters<typeof fileFailure>[0],
  reach: Reach,
  prepared: readonly Prepared[],
  first: Prepared,
): Promise<CallFailure> {
  if (result.kind === 'unknown')
    return {
      kind: 'unknown',
      what: `the files were changed (${quoted(prepared.map(item => item.path))})`,
      look: 'Files info on each of them',
    }
  const asked = (item: Prepared): FileAsk => ({
    ...reach,
    act: 'replace',
    path: item.path,
    expectedVersion: item.identity.version,
  })
  if (result.reason === 'notAuthorized')
    for (const item of prepared) {
      const beyond = outside(asked(item))
      if (beyond !== undefined) return beyond
    }
  let told = first
  for (const item of prepared) {
    const now = await reach.files.stat({ path: item.path }).catch(() => null)
    if (now?.kind === 'done' && now.value.version === item.identity.version) continue
    told = item
    break
  }
  return fileFailure(result, asked(told))
}

/** On the condition of the content read; where that cannot be checked, of the version it was read at. */
async function replaceRead(files: Reach['files'], item: Prepared) {
  const bytes = new TextEncoder().encode(item.after)
  const write = { path: item.path, bytes, mode: 'replace' } as const
  const result = await files.write({ ...write, expected: readBy(item) })
  if (result.kind !== 'rejected' || result.reason !== 'unsupported')
    return { result, isGuarded: true }
  const again = { ...write, expectedVersion: item.identity.version }
  return { result: await files.write(again), isGuarded: false }
}

async function editOne(reach: Reach, item: Prepared, applied: string): Promise<Answer> {
  const { files, directory } = reach
  const { path, identity } = item
  const { result, isGuarded } = await replaceRead(files, item)
  if (result.kind === 'done') {
    const { version, kept, leftover } = result.value
    const effect = writeEffectOf(result.value)
    const aside = `${kept === undefined ? '' : setAsideNote(kept.id, 'this file')}${leftoverNote(leftover)}${isGuarded ? '' : UNGUARDED}`
    const text = `${confirmation(result, value => `${pathSaid('path', path, directory)} ${identityText(value)} write_effect=${effect}`)}${aside}\n${applied}`
    return {
      text,
      data: {
        version,
        effect,
        ...(kept && { set_aside: kept.id }),
        ...(leftover && { leftover: leftover.id }),
        ...(!isGuarded && { unguarded: true }),
      },
    }
  }
  if (result.kind === 'unknown') {
    const after = await files.stat({ path }).catch(() => undefined)
    if (after?.kind === 'done' && after.value.version === identity.version) {
      const what = `the write of ${namedPath(path, directory)} gave no clear answer, but the file is still at the version it had${asideNote(result)}`
      return { failure: { kind: 'fault', what, effect: 'none' } }
    }
  }
  const ask = { ...reach, act: 'replace', path, expectedVersion: identity.version } as const
  return { failure: await fileFailure(result, ask) }
}

export async function editFiles(
  reach: Reach,
  edits: readonly ExactEdit[],
  batch: boolean,
): Promise<Answer> {
  const placed = edits.map((edit, index) => ({ edit, at: batch ? `edits[${String(index)}].` : '' }))
  const plan = await prepare(reach, placed)
  if ('failure' in plan) return plan
  const applied = `applied diff\n${plan.prepared
    .map(item => diff(item.path, item.before, item.after, item.identity.version))
    .join('\n')}`
  const [only] = plan.prepared
  return batch || only === undefined
    ? editBatch(reach, plan.prepared, applied)
    : editOne(reach, only, applied)
}

function batchConfirmation({ requestId, value }: Done<FileBatchOutcome>): string {
  return `done request=${JSON.stringify(requestId)}\ndone batch=${JSON.stringify(value.batch)}\nconfirmed published=${JSON.stringify(value.published)}`
}
