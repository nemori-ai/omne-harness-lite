import {
  fileEffects,
  scopeRootOf,
  scopeRoots,
  segmentsBelow,
  withinScope,
  type FacilityReason,
  type FileEffect,
  type FileInformation,
  type FileKeptRef,
  type FileUnsettled,
  type FileSetAsideFull,
  type FilesScope,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import type { FilesAuthorEnvironment } from './environment.ts'
import { looksRelative, placePath, styleOf, type WorkingDirectory } from './files-paths.ts'
import type { Undone } from './text.ts'

type Files = FilesAuthorEnvironment['files']

/** One request to the files of the call, as the call asked for it: what is told of a refusal, and looked at after it. */
export type FileAsk = Readonly<{
  files: Files
  directory: WorkingDirectory | undefined
  scope: FilesScope | undefined
  /** What was to be done to the path; `read` changes nothing. */
  act: 'read' | 'list' | 'create' | 'replace' | 'make' | 'remove' | 'move' | 'copy'
  path: string
  target?: string
  expectedVersion?: string | undefined
  /** The call allowed what stands in the way: to replace the target, or to remove what a folder holds. */
  allowed?: boolean
  /** The most entries or hits the call asked of one page. */
  limit?: number
}>

const DONE_TO: Readonly<Record<FileAsk['act'], string>> = {
  read: 'read',
  list: 'listed',
  create: 'written',
  replace: 'written',
  make: 'made',
  remove: 'removed',
  move: 'moved',
  copy: 'copied',
}
const readsOnly = ({ act }: FileAsk) => act === 'read' || act === 'list'
const quote = (path: string) => JSON.stringify(path)
export function namedPath(path: string, directory: WorkingDirectory | undefined): string {
  const placed = placePath(path, directory)
  return placed === path ? quote(path) : `${quote(path)} (${placed})`
}
const nameOf = (ask: FileAsk, path = ask.path) => namedPath(path, ask.directory)

type Seen = FileInformation | FacilityReason | null
async function look(ask: FileAsk, path = ask.path): Promise<Seen> {
  const seen = await ask.files.stat({ path }).catch(() => null)
  if (seen?.kind === 'done') return seen.value
  return seen?.kind === 'rejected' ? seen.reason : null
}
const isThere = (seen: Seen): seen is FileInformation => typeof seen === 'object' && seen !== null
function stateOf(seen: Seen): string | null {
  if (seen === 'notFound') return 'nothing is there'
  if (!isThere(seen)) return null
  if (seen.type === 'directory') return 'a folder is there'
  if (seen.type === 'symlink') return 'a symbolic link is there'
  return `a file of ${String(seen.sizeBytes)} bytes is there, version ${quote(seen.version)}`
}

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const stale = (why: string, seen: Seen): CallFailure => ({
  kind: 'stale',
  why,
  now: stateOf(seen),
  read: 'Files info',
})

const FIND = 'list its folder with Files list, or look for the name with Files find'
async function notFound(ask: FileAsk): Promise<CallFailure> {
  const { act, target } = ask
  if (act === 'create' || act === 'make')
    return closed(
      `the folder that holds ${nameOf(ask)} does not exist`,
      'send it with parents=true, which makes the folder first',
    )
  if (target !== undefined && isThere(await look(ask)))
    return {
      kind: 'needs',
      why: `the folder that holds ${nameOf(ask, target)} does not exist`,
      first: 'make that folder with Files mkdir',
    }
  return closed(`there is nothing at ${nameOf(ask)}`, FIND)
}

function notDirectory(ask: FileAsk): CallFailure {
  const paths = [ask.path, ...(ask.target === undefined ? [] : [ask.target])]
  const slashed = paths.find(path => /[/\\]$/u.test(path))
  return slashed === undefined
    ? closed(
        `${paths.map(path => nameOf(ask, path)).join(' or ')} leads through something that is not a folder`,
        'look at each part of the path with Files info',
      )
    : closed(
        `${nameOf(ask, slashed)} ends in a slash, and what is there is not a folder`,
        'leave the slash out',
      )
}

async function conflict(ask: FileAsk): Promise<CallFailure> {
  const { act, expectedVersion, allowed = false, target } = ask
  if (readsOnly(ask))
    return { kind: 'busy', why: `${nameOf(ask)} was replaced while it was opened`, again: 'now' }
  const seen = await look(ask)
  if (act === 'create' || act === 'make') {
    if (seen === 'notDirectory') return notDirectory(ask)
    const over =
      act === 'create' && isThere(seen) && seen.type === 'file'
        ? '; mode "replace" writes over it'
        : ''
    return isThere(seen)
      ? stale(`${nameOf(ask)} already exists${over}`, seen)
      : stale(`the folder of ${nameOf(ask)} was replaced meanwhile`, seen)
  }
  if (expectedVersion !== undefined && isThere(seen) && seen.version !== expectedVersion)
    return stale(`${nameOf(ask)} is not at version ${quote(expectedVersion)} any more`, seen)
  if (act === 'remove' && !allowed && isThere(seen) && seen.type === 'directory')
    return closed(
      `${nameOf(ask)} is a folder with things in it`,
      'send it with recursive=true, which removes them too',
    )
  if (target !== undefined) {
    const there = await look(ask, target)
    if (isThere(there))
      return stale(
        `${nameOf(ask, target)} already exists${allowed ? ' and cannot be replaced by it' : '; replace=true writes over it'}`,
        there,
      )
  }
  return stale(`${nameOf(ask)} changed meanwhile`, seen)
}

const OPERATIONS: Readonly<Record<FileAsk['act'], ScopedFileOperation>> = {
  read: 'read',
  list: 'list',
  create: 'write',
  replace: 'write',
  make: 'mkdir',
  remove: 'remove',
  move: 'move',
  copy: 'copy',
}
type Effect = Readonly<{ path: string; effect: FileEffect }>
function effectsOf({ act, path, target }: FileAsk): readonly Effect[] {
  const effects: Readonly<{ path: FileEffect; target?: FileEffect }> = fileEffects[OPERATIONS[act]]
  const source = { path, effect: effects.path }
  return target === undefined || effects.target === undefined
    ? [source]
    : [source, { path: target, effect: effects.target }]
}
const outside = (ask: FileAsk) => {
  const { scope, directory } = ask
  return scope === undefined
    ? undefined
    : effectsOf(ask).find(each => {
        const placed = placePath(each.path, directory)
        return !withinScope(scope, each.effect, placed, styleOf(placed))
      })
}
const rootsOf = (scope: FilesScope | undefined, effect: FileEffect) =>
  scope === undefined ? [] : [...(scopeRoots(scope, effect) ?? [])]

export function outsideScope(
  scope: FilesScope | undefined,
  effect: FileEffect,
  name: string,
): CallFailure {
  const roots = rootsOf(scope, effect)
  const where = roots.length === 0 ? 'nowhere' : `only under ${roots.map(quote).join(', ')}`
  return {
    kind: 'denied',
    why: `${name} is outside the files of this session, which may ${effect} ${where}`,
    change:
      'Use a path there, or ask the person to change the setting for files outside the workspace',
  }
}

function notAuthorized(ask: FileAsk): CallFailure {
  const beyond = outside(ask)
  if (beyond !== undefined) return outsideScope(ask.scope, beyond.effect, nameOf(ask, beyond.path))
  const doing = readsOnly(ask) ? 'read' : 'change'
  return {
    kind: 'denied',
    why: `this machine does not let the server ${doing} ${nameOf(ask)}: its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session`,
    change: null,
  }
}

/** Whether no root of the scope holds both paths: they lie across two of its roots. */
function acrossRoots(ask: FileAsk): boolean {
  const { scope, directory } = ask
  const effects = effectsOf(ask)
  if (scope === undefined || effects.length < 2) return false
  const placed = effects.map(each => placePath(each.path, directory))
  const held = effects.every(({ effect }, index) => {
    const path = placed[index] ?? ''
    return scopeRootOf(scope, effect, path, styleOf(path)) !== undefined
  })
  const roots = [...rootsOf(scope, 'read'), ...rootsOf(scope, 'write')]
  return (
    held &&
    !roots.some(root =>
      placed.every(each => segmentsBelow(root, each, styleOf(each)) !== undefined),
    )
  )
}

const LINK = 'use the path the link leads to; Shell can show it'
async function unsupported(ask: FileAsk): Promise<CallFailure> {
  const { act, target } = ask
  if (acrossRoots(ask))
    return closed(
      `the paths are under two different roots of the files of this session, and this machine cannot ${act} across them`,
      'Files read and Files write can carry a text across',
    )
  if (target !== undefined)
    return closed(
      `this machine cannot ${act} ${nameOf(ask)} there: the paths are on different disks, or one is a link or a special file`,
      null,
    )
  const seen = await look(ask)
  if (isThere(seen) && seen.type === 'directory')
    return closed(`${nameOf(ask)} is a folder, not a file`, 'Files list shows what is in it')
  if (isThere(seen) && seen.type === 'file' && act === 'list')
    return closed(`${nameOf(ask)} is a file, not a folder`, 'Files read shows what is in it')
  return closed(
    `${nameOf(ask)} is a symbolic link or a special file, which Files does not follow`,
    LINK,
  )
}

const LIMIT = 'one page does not hold that many; leave it out for the most, and go on with after'
async function invalidInput(ask: FileAsk): Promise<CallFailure> {
  const { limit } = ask
  if (limit !== undefined && (await look(ask)) !== 'invalidInput')
    return { kind: 'invalid', problems: oneProblem('limit', given(limit), LIMIT) }
  const paths = [ask.path, ...(ask.target === undefined ? [] : [ask.target])]
  const relative = ask.directory === undefined ? paths.find(looksRelative) : undefined
  const wrong = relative ?? ask.path
  const takes =
    relative === undefined
      ? `this machine does not take these arguments: the path must name a file or folder on it${ask.act === 'read' ? ', and a page must not be larger than its largest' : ''}`
      : 'it takes an absolute path, because this call has no working directory'
  const at = wrong === ask.path ? 'path' : 'target'
  return { kind: 'invalid', problems: oneProblem(at, given(wrong), takes) }
}

const NOT_REACHED: CallFailure = {
  kind: 'fault',
  what: 'the files of this machine could not be reached',
  effect: 'none',
}

const LOSABLE = 'and without that room the change could lose their work'
function noRoomAside(room: FileSetAsideFull, ask: FileAsk): CallFailure {
  return room.full === 'setAside'
    ? {
        kind: 'needs',
        why: `the room this server has for what other programs write to a file while it is changed is full, though the disk is not, ${LOSABLE}`,
        first: `wait until ${new Date(room.freesAtMs).toISOString()}, when the oldest in it is let go, or ask the person to give that room more space`,
      }
    : closed(
        `${nameOf(ask)} is too large for the room this server has for what other programs write to a file while it is changed: it holds files of up to ${String(room.mostBytes)} bytes, ${LOSABLE}`,
        'write the new text to another file, or ask the person to give that room more space',
      )
}

const caughtNote = (kept: FileKeptRef) =>
  `; another program wrote into the new text before it was taken back, and that is not in the file but was set aside as ${kept.id}: tell the person`

const REFUSALS: Readonly<
  Record<FacilityReason, (ask: FileAsk) => CallFailure | Promise<CallFailure>>
> = {
  notFound,
  notDirectory,
  conflict,
  notAuthorized,
  unsupported,
  invalidInput,
  busy: ask => ({
    kind: 'needs',
    why: `${nameOf(ask)} is in use by another program or by the system`,
    first: 'end what uses it, or ask the person to',
  }),
  capacity: () => ({
    kind: 'needs',
    why: 'the disk is full, or the space allowed on it is used up',
    first: 'free some space, or ask the person to',
  }),
  closed: () => NOT_REACHED,
  unavailable: () => NOT_REACHED,
  effectUnknown: ask => notKnown(ask),
}

function unsettledNote({ kept, leftover }: FileUnsettled): string {
  const said = [
    ...(kept ? [`what another program wrote to it meanwhile was set aside as ${kept.id}`] : []),
    ...(leftover ? [`what an earlier change left beside it as ${leftover.id}`] : []),
  ]
  return said.length === 0 ? '' : ` (${said.join(', ')}: tell the person)`
}

export const asideNote = (refused: Undone): string =>
  refused.kind === 'unknown' ? unsettledNote(refused) : ''

function notKnown(ask: FileAsk, aside = ''): CallFailure {
  return readsOnly(ask)
    ? {
        kind: 'fault',
        what: `the file system gave no clear answer for ${nameOf(ask)}`,
        effect: 'none',
      }
    : {
        kind: 'unknown',
        what: `${nameOf(ask)} was ${DONE_TO[ask.act]}${aside}`,
        look: 'Files info',
      }
}

/** Why a request to the files was not done: the refusal, and what stands there now when that tells the next step. */
export async function fileFailure(refused: Undone, ask: FileAsk): Promise<CallFailure> {
  if (refused.kind === 'unknown') return notKnown(ask, asideNote(refused))
  if ('full' in refused) return noRoomAside(refused, ask)
  const failure = await REFUSALS[refused.reason](ask)
  return 'kept' in refused && refused.kept !== undefined && 'why' in failure
    ? { ...failure, why: `${failure.why}${caughtNote(refused.kept)}` }
    : failure
}
