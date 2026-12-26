import type {
  FileBatchCondition,
  FileBatchOutcome,
  FileKeptRef,
  FileSetAsideAt,
} from '@omne-harness/execution-environment-contract'
import {
  callFailureText,
  given,
  type CallFailure,
  type CallProblem,
} from '@omne-harness/tool-contract/provider'
import type { SeenFiles } from './seen-files.ts'
import { fileFailure, namedPath, outside, type FileAsk } from './files-failures.ts'
import {
  isAllSeen,
  LINES_SHOWN,
  readNow,
  shownNow,
  standingOf,
  type Now,
  type Standing,
} from './files-now.ts'
import { pathSaid } from './files-paths.ts'
import {
  changedSinceRead,
  keptChanging,
  metIn,
  notRead,
  onTopNote,
  putOf,
  receiptOf,
  withCaught,
  writeFailure,
  writeOver,
} from './files-replace.ts'
import type { Answer, Failed } from './program-side.ts'
import type { ExactEdit } from './protocol.ts'
import { confirmation, diff, leftoverNote, setAsideNote, UNGUARDED, type Done } from './text.ts'

type Reach = Pick<FileAsk, 'files' | 'directory' | 'scope'>
type Placed = Readonly<{ edit: ExactEdit; at: string }>
type Prepared = Readonly<{
  ask: FileAsk
  now: Now
  standing: Standing
  edits: readonly Placed[]
  before: string
  after: string
}>

const TEXT_ONLY = 'write it whole with write, or, with Shell among your tools, change it there'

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

/** Another program got in the way: it is looked at and judged anew. */
type Met = Readonly<{ kind: 'met' }>
const MET: Met = Object.freeze({ kind: 'met' })

type Looked = Pick<Prepared, 'ask' | 'now' | 'standing' | 'edits' | 'before'>

async function lookAt(
  ask: FileAsk,
  edits: readonly Placed[],
  seen: SeenFiles,
): Promise<Looked | Failed | Met> {
  const now = await readNow(ask, seen.look)
  if ('kind' in now && now.kind === 'moved') return MET
  if ('kind' in now) return { failure: await notRead(now.result, { ...ask, act: 'read' }) }
  if (!now.isText || now.bytes === null) {
    const why = `${namedPath(ask.path, ask.directory)} is not UTF-8 text, and an edit works on text only`
    return { failure: { kind: 'closed', why, instead: TEXT_ONLY } }
  }
  const standing = await standingOf(now, ask, seen)
  const before = new TextDecoder('utf-8', { ignoreBOM: true }).decode(now.bytes)
  return { ask, now, standing, edits, before }
}

type Unfit = Readonly<{ looked: Looked; problems: readonly CallProblem[] }>
const said = ({ at, takes }: CallProblem) => `${at}: ${takes}`

/** Told of files the caller has not seen as they are now with what stands in them now, else as faults of the call. */
function unfitFailure(unfit: readonly Unfit[], seen: SeenFiles): CallFailure {
  const stale = unfit.filter(({ looked }) => looked.standing.kind === 'changed')
  const [first, ...rest] = unfit.flatMap(({ problems }) => problems)
  if (first === undefined) throw new Error('an edit that does not fit has a problem')
  if (stale.length === 0) return { kind: 'invalid', problems: [first, ...rest] }
  const others = unfit.filter(one => !stale.includes(one)).flatMap(({ problems }) => problems)
  let room = LINES_SHOWN
  let isMore = false
  const views = stale.map(({ looked: { ask, now, standing } }) => {
    const shown = shownNow(now, standing, room)
    room -= shown.used
    isMore ||= shown.isMore
    if (shown.isAll) seen.shown(ask.path)
    return stale.length === 1 ? shown.text : `${namedPath(ask.path, ask.directory)}: ${shown.text}`
  })
  const why = [
    ...stale.map(
      ({ looked, problems }) => `${changedSinceRead(looked.ask)}: ${problems.map(said).join('; ')}`,
    ),
    ...others.map(said),
  ].join('; ')
  return { kind: 'stale', why, now: views.join('\n'), read: isMore ? 'Files read' : null }
}

async function prepare(
  reach: Reach,
  edits: readonly Placed[],
  seen: SeenFiles,
): Promise<Readonly<{ prepared: readonly Prepared[] }> | Failed | Met> {
  const grouped = Map.groupBy(edits, ({ edit }) => edit.path)
  const prepared: Prepared[] = []
  const looks: Looked[] = []
  const unfit: Unfit[] = []
  for (const [path, changes] of grouped) {
    const looked = await lookAt({ ...reach, act: 'replace', path }, changes, seen)
    if ('failure' in looked || 'kind' in looked) return looked
    const { token } = looked.now.identity.object
    const twin = looks.find(({ now }) => now.identity.object.token === token)
    if (twin !== undefined) {
      const why = `${JSON.stringify(path)} and ${JSON.stringify(twin.ask.path)} are one file under two paths`
      return {
        failure: { kind: 'closed', why, instead: 'name the file by one path in every edit' },
      }
    }
    looks.push(looked)
    const changed = applyEdits(looked.before, changes, namedPath(path, reach.directory))
    if ('text' in changed) prepared.push({ ...looked, after: changed.text })
    else unfit.push({ looked, problems: changed })
  }
  return unfit.length === 0 ? { prepared } : { failure: unfitFailure(unfit, seen) }
}

const quoted = (paths: readonly string[]) =>
  paths.length === 0 ? 'none' : paths.map(path => JSON.stringify(path)).join(', ')

const asideOf = ({ path, kept }: FileSetAsideAt) => `${JSON.stringify(path)} as ${kept.id}`

type Published = Pick<FileBatchOutcome, 'published' | 'kept' | 'leftover'>
function asideSaid({ kept = [], leftover = [] }: Published): string {
  const aside = [
    ...kept.map(each => `what another program wrote to ${asideOf(each)}`),
    ...leftover.map(each => `what an earlier change left beside ${asideOf(each)}`),
  ]
  return aside.length === 0 ? '' : `; set aside: ${aside.join(', ')}`
}

function unsettled(value: Published, planned: readonly string[]): CallFailure {
  const open = planned.filter(path => !value.published.includes(path))
  return {
    kind: 'unknown',
    what: `every file was changed (changed: ${quoted(value.published)}; not confirmed: ${quoted(open)}${asideSaid(value)})`,
    look: 'Files info on each file that is not confirmed',
  }
}

type Commit =
  | Readonly<{
      result: Awaited<ReturnType<Reach['files']['commitBatch']>>
      isGuarded: boolean
    }>
  | Met

/** On the condition of the contents they are judged by; where the disk cannot check those at the write, looked at once more just before. */
async function commitOver(prepared: readonly Prepared[], seen: SeenFiles): Promise<Commit> {
  const [first] = prepared
  if (first === undefined) throw new Error('a batch holds at least one file')
  const { files } = first.ask
  const entryOf = ({ ask, after }: Prepared, condition: FileBatchCondition) => ({
    path: ask.path,
    bytes: new TextEncoder().encode(after),
    ...condition,
  })
  const result = await files.commitBatch({
    entries: prepared.map(item => entryOf(item, { expected: { digest: item.now.digest } })),
  })
  if (result.kind !== 'rejected' || result.reason !== 'unsupported')
    return { result, isGuarded: true }
  const entries: ReturnType<typeof entryOf>[] = []
  for (const item of prepared) {
    const again = await readNow(item.ask, seen.look, 0)
    if ('kind' in again && again.kind === 'refused')
      return { result: again.result, isGuarded: false }
    if ('kind' in again || again.digest !== item.now.digest) return MET
    entries.push(entryOf(item, { expectedVersion: again.identity.version }))
  }
  return { result: await files.commitBatch({ entries }), isGuarded: false }
}

const listed = (each: FileSetAsideAt) => ({ path: each.path, id: each.kept.id })
const appliedText = (prepared: readonly Prepared[]) =>
  `applied diff\n${prepared
    .map(({ ask, before, after, now }) => diff(ask.path, before, after, now.identity.version))
    .join('\n')}`

type Round = Readonly<{
  done: Done<FileBatchOutcome>
  items: readonly Prepared[]
  isGuarded: boolean
}>

function batchAnswer(rounds: readonly Round[]): Answer {
  const over = overall(rounds)
  const { published, kept, leftover } = over
  const items = rounds.flatMap(round => round.items)
  const onTop = items.filter(({ standing }) => standing.kind === 'changed')
  const isGuarded = rounds.every(round => round.isGuarded)
  const notes = [
    ...kept.map(each => setAsideNote(each.kept.id, JSON.stringify(each.path))),
    ...leftover.map(each => leftoverNote(each.kept, JSON.stringify(each.path))),
    ...(isGuarded ? [] : [UNGUARDED]),
    ...onTop.map(({ ask, standing }) => onTopNote(ask, standing)),
  ].join('')
  return {
    text: `${rounds.map(({ done }) => batchConfirmation(done)).join('\n')}${notes}\n${appliedText(items)}`,
    data: {
      published,
      ...(kept.length > 0 && { set_aside: kept.map(listed) }),
      ...(leftover.length > 0 && { leftover: leftover.map(listed) }),
      ...(!isGuarded && { unguarded: true }),
      ...(onTop.length > 0 && { changed_since_read: onTop.map(({ ask }) => ask.path) }),
    },
  }
}

function overall(rounds: readonly Pick<Round, 'done'>[]): Required<Published> {
  const values = rounds.map(({ done }) => done.value)
  return {
    published: values.flatMap(({ published }) => published),
    kept: values.flatMap(({ kept = [] }) => kept),
    leftover: values.flatMap(({ leftover = [] }) => leftover),
  }
}

/** Some files are changed already: what is said of the others does not say that nothing was done. */
function partly(rounds: readonly Round[], open: readonly string[], why: CallFailure): CallFailure {
  if (rounds.length === 0) return why
  const over = overall(rounds)
  return {
    kind: 'reported',
    text: `Files patch changed some of the files and not the others: changed: ${quoted(over.published)}; not changed: ${quoted(open)}${asideSaid(over)}. Do not send the edits of the changed files again. Of the others: ${callFailureText('patch', why)}`,
  }
}

async function editBatch(reach: Reach, edits: readonly Placed[], seen: SeenFiles): Promise<Answer> {
  const rounds: Round[] = []
  let open = edits
  const paths = () => [...new Set(open.map(({ edit }) => edit.path))]
  const stopped = (why: CallFailure) => ({ failure: partly(rounds, paths(), why) })
  for (let left = seen.attempts; left > 0; left -= 1) {
    const plan = await prepare(reach, open, seen)
    if ('kind' in plan) continue
    if ('failure' in plan) return stopped(plan.failure)
    const { prepared } = plan
    const commit = await commitOver(prepared, seen)
    if ('kind' in commit) continue
    const { result, isGuarded } = commit
    if (result.kind !== 'done') {
      if (result.kind === 'rejected' && result.reason === 'conflict') continue
      return stopped(await batchFailure(result, prepared))
    }
    const { value } = result
    const items = prepared.filter(({ ask }) => value.published.includes(ask.path))
    for (const { ask, now, standing } of items)
      if (!isAllSeen(now, standing)) seen.notAllShown(ask.path)
    if (value.kind === 'committed')
      return batchAnswer([...rounds, { done: result, items: prepared, isGuarded }])
    const planned = [...new Set(edits.map(({ edit }) => edit.path))]
    if (value.reason !== 'conflict')
      return { failure: unsettled(overall([...rounds, { done: result }]), planned) }
    if (items.length > 0) rounds.push({ done: result, items, isGuarded })
    open = open.filter(({ edit }) => !value.published.includes(edit.path))
  }
  return stopped(keptChanging(quoted(paths()), seen.attempts, []))
}

async function batchFailure(
  result: Parameters<typeof fileFailure>[0],
  prepared: readonly Prepared[],
): Promise<CallFailure> {
  if (result.kind === 'unknown')
    return {
      kind: 'unknown',
      what: `the files were changed (${quoted(prepared.map(({ ask }) => ask.path))})`,
      look: 'Files info on each of them',
    }
  if (result.reason === 'notAuthorized')
    for (const { ask } of prepared) {
      const beyond = outside(ask)
      if (beyond !== undefined) return beyond
    }
  const [first] = prepared
  if (first === undefined) throw new Error('a batch holds at least one file')
  return fileFailure(result, first.ask)
}

async function editOne(reach: Reach, edits: readonly Placed[], seen: SeenFiles): Promise<Answer> {
  const caught: FileKeptRef[] = []
  const [{ edit: { path = '' } = {} } = {}] = edits
  for (let left = seen.attempts; left > 0; left -= 1) {
    const plan = await prepare(reach, edits, seen)
    if ('kind' in plan) continue
    if ('failure' in plan) return { failure: withCaught(plan.failure, caught) }
    const [item] = plan.prepared
    if (item === undefined) throw new Error('an edit names a file')
    const { ask, now, standing, after } = item
    const bytes = new TextEncoder().encode(after)
    const attempt = await writeOver(ask, { now, bytes, look: seen.look })
    const met = metIn(attempt)
    if (met !== null) caught.push(...met)
    if (met !== null || 'kind' in attempt) continue
    const { result, isGuarded } = attempt
    if (result.kind !== 'done')
      return { failure: withCaught(await writeFailure(result, ask, now), caught) }
    if (!isAllSeen(now, standing)) seen.notAllShown(ask.path)
    const put = putOf(result, { ask, standing, isGuarded, caught })
    const receipt = receiptOf(put, pathSaid('path', ask.path, ask.directory))
    return {
      text: `${confirmation(result, () => receipt)}${put.note}\n${appliedText([item])}`,
      data: put.data,
    }
  }
  return { failure: keptChanging(namedPath(path, reach.directory), seen.attempts, caught) }
}

export function editFiles(
  reach: Reach,
  edits: readonly ExactEdit[],
  seen: SeenFiles,
  batch: boolean,
): Promise<Answer> {
  const placed = edits.map((edit, index) => ({ edit, at: batch ? `edits[${String(index)}].` : '' }))
  return batch ? editBatch(reach, placed, seen) : editOne(reach, placed, seen)
}

function batchConfirmation({ requestId, value }: Done<FileBatchOutcome>): string {
  return `done request=${JSON.stringify(requestId)}\ndone batch=${JSON.stringify(value.batch)}\nconfirmed published=${JSON.stringify(value.published)}`
}
