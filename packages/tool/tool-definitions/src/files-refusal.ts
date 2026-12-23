import {
  fileEffects,
  scopeRootOf,
  scopeRoots,
  segmentsBelow,
  withinScope,
  type FileEffect,
  type FilesScope,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import { placePath, type WorkingDirectory } from './files-paths.ts'
import type { Arguments } from './protocol.ts'

const OPERATIONS: Readonly<Record<string, ScopedFileOperation>> = {
  read: 'read',
  open: 'read',
  info: 'stat',
  list: 'list',
  find: 'search',
  write: 'write',
  mkdir: 'mkdir',
  delete: 'remove',
  edit: 'commitBatch',
  patch: 'commitBatch',
  move: 'move',
  copy: 'copy',
}

type Asked = Readonly<{ path: string; effect: FileEffect }>

function askedOf(command: string, args: Arguments, directory: WorkingDirectory | undefined) {
  const operation = OPERATIONS[command]
  if (operation === undefined) return []
  const effects: Readonly<{ path: FileEffect; target?: FileEffect }> = fileEffects[operation]
  const paths = command === 'patch' ? args.edits().map(edit => edit.path) : [args.text('path')]
  const asked: Asked[] = paths.map(path => ({
    path: placePath(path, directory),
    effect: effects.path,
  }))
  if (effects.target !== undefined)
    asked.push({ path: placePath(args.text('target'), directory), effect: effects.target })
  return asked
}

const REFUSED = /^rejected request="[^"]*" reason=notAuthorized/u
const UNSUPPORTED = /^rejected request="[^"]*" reason=unsupported$/u
const ACROSS =
  'the paths are under two different roots of the files this session may reach, and this machine cannot move or copy across them'

/** Whether no root of the scope holds every path asked: the paths lie across two of its roots. */
function acrossRoots(scope: FilesScope, asked: readonly Asked[]): boolean {
  const roots = [...(scopeRoots(scope, 'read') ?? []), ...(scopeRoots(scope, 'write') ?? [])]
  if (
    asked.length < 2 ||
    asked.some(each => scopeRootOf(scope, each.effect, each.path) === undefined)
  )
    return false
  return !roots.some(root => asked.every(each => segmentsBelow(root, each.path) !== undefined))
}

// The fence decides; a refusal outside the files this call may reach only says why, by `withinScope`.
export function explainedRefusal(
  text: string,
  input: Readonly<{
    command: string
    args: Arguments
    scope: FilesScope | undefined
    directory: WorkingDirectory | undefined
  }>,
): string {
  const { scope } = input
  if (scope === undefined) return text
  if (UNSUPPORTED.test(text))
    return acrossRoots(scope, askedOf(input.command, input.args, input.directory))
      ? `${text} ${ACROSS}`
      : text
  if (!REFUSED.test(text)) return text
  const outside = askedOf(input.command, input.args, input.directory).find(
    asked => !withinScope(scope, asked.effect, asked.path),
  )
  if (outside === undefined) return text
  const doing = outside.effect === 'read' ? 'reading' : 'writing'
  const why =
    scopeRoots(scope, outside.effect)?.length === 0
      ? `no workspace is attached that this session may use for ${doing}: attach one first`
      : `the setting for files outside the workspace keeps this call from ${doing} there`
  return text.replace(
    'reason=notAuthorized',
    `reason=outsideScope path=${JSON.stringify(outside.path)} effect=${outside.effect} ${why}`,
  )
}
