import {
  fileEffects,
  scopeRootOf,
  scopeRoots,
  segmentsBelow,
  takesWhole,
  type FileEffect,
  type FilesScope,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import { placePath, type WorkingDirectory } from './files-paths.ts'
import type { Arguments } from './protocol.ts'
import { scopeRefusal, scopeRefusalText, type PathUse } from './scope-refusal.ts'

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

function askedOf(
  command: string,
  args: Arguments,
  directory: WorkingDirectory | undefined,
): readonly PathUse[] {
  const operation = OPERATIONS[command]
  if (operation === undefined) return []
  const effects: Readonly<{ path: FileEffect; target?: FileEffect }> = fileEffects[operation]
  const paths = command === 'patch' ? args.edits().map(edit => edit.path) : [args.text('path')]
  const asked: PathUse[] = paths.map(path => ({
    path: placePath(path, directory),
    effect: effects.path,
    whole: takesWhole(operation, args.flag('recursive')),
  }))
  if (effects.target !== undefined)
    asked.push({
      path: placePath(args.text('target'), directory),
      effect: effects.target,
      whole: false,
    })
  return asked
}

const REFUSED = /^rejected request="[^"]*" reason=notAuthorized/u
const UNSUPPORTED = /^rejected request="[^"]*" reason=unsupported$/u
const ACROSS =
  'the paths are under two different roots of the files this session may reach, and this machine cannot move or copy across them'

/** Whether no root of the scope holds every path asked: the paths lie across two of its roots. */
function acrossRoots(scope: FilesScope, asked: readonly PathUse[]): boolean {
  const roots = [...(scopeRoots(scope, 'read') ?? []), ...(scopeRoots(scope, 'write') ?? [])]
  if (
    asked.length < 2 ||
    asked.some(each => scopeRootOf(scope, each.effect, each.path) === undefined)
  )
    return false
  return !roots.some(root => asked.every(each => segmentsBelow(root, each.path) !== undefined))
}

// The fence decides; a refusal of what the scope of the call does not let it use only says why.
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
  const asked = () => askedOf(input.command, input.args, input.directory)
  if (UNSUPPORTED.test(text)) return acrossRoots(scope, asked()) ? `${text} ${ACROSS}` : text
  if (!REFUSED.test(text)) return text
  for (const use of asked()) {
    const refusal = scopeRefusal(scope, use)
    if (refusal !== undefined)
      return text.replace('reason=notAuthorized', () => scopeRefusalText(refusal))
  }
  return text
}
