import { join } from 'node:path'
import {
  excludedBelow,
  scopeRoots,
  scopeStanding,
  segmentsBelow,
  type ExcludedRoot,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { styleOf } from './files-paths.ts'

/** A use of one path: to read or to write it, with all that lies below it when `whole`. */
export type PathUse = Readonly<{ path: string; effect: FileEffect; whole: boolean }>

type Cause =
  | Readonly<{ kind: 'nothing-attached' | 'setting' | 'untold' }>
  | Readonly<{ kind: 'excluded'; by: ExcludedRoot }>

export type ScopeRefusal = PathUse & Readonly<{ cause: Cause }>

function causeOf(scope: FilesScope, { path, effect, whole }: PathUse): Cause | undefined {
  const standing = scopeStanding(scope, effect, path, styleOf(path))
  if (standing.kind === 'excluded') return standing
  if (standing.kind === 'outside') {
    const roots = scopeRoots(scope, effect)
    if (roots === undefined) return { kind: 'untold' }
    return { kind: roots.length === 0 ? 'nothing-attached' : 'setting' }
  }
  const by = whole ? excludedBelow(scope, effect, path, styleOf(path)) : undefined
  return by === undefined ? undefined : { kind: 'excluded', by }
}

/** Why the scope of a call does not let it use a path; undefined: it does. */
export function scopeRefusal(scope: FilesScope, use: PathUse): ScopeRefusal | undefined {
  const cause = causeOf(scope, use)
  return cause === undefined ? undefined : { ...use, cause }
}

const quote = (path: string) => JSON.stringify(path)
type Denied = Extract<CallFailure, { kind: 'denied' }>
const denied = (why: string, change: string | null): Denied => ({ kind: 'denied', why, change })
const sentence = (text: string) => (text.endsWith('.') ? text.slice(0, -1) : text)
const ONLY = 'this workspace is attached to this session for reference only'
const SOURCE = 'this is the source your copy was made from'

function excludedFailure({ path, effect }: PathUse, by: ExcludedRoot, name: string): Denied {
  const below = segmentsBelow(by.root, path, styleOf(path))
  const place =
    below === undefined
      ? `${name} holds ${quote(by.root)}, which is left out of this call`
      : `${name} is in ${quote(by.root)}`
  const { why } = by
  if (effect === 'read')
    return denied(`${place}: ${sentence(why ?? 'this call may not read there')}`, null)
  if (by.below === 'deepest' && why !== undefined) return denied(`${place}: ${sentence(why)}`, null)
  if (by.below === 'all' && by.instead !== undefined) {
    const own = join(by.instead, ...(below ?? []))
    return denied(
      `${place}: ${sentence(why ?? SOURCE)}`,
      `In your copy it is ${quote(own)}: change it there`,
    )
  }
  return denied(`${place}: ${sentence(why ?? ONLY)}`, 'Read it, and change nothing in it')
}

/** What a caller can do about a path that the scope of its call does not let it use; `name` is how the call named it. */
export function scopeFailure(
  scope: FilesScope,
  { cause, ...use }: ScopeRefusal,
  name: string,
): Denied {
  const { effect } = use
  switch (cause.kind) {
    case 'nothing-attached':
      return denied(
        `${name} cannot be used: no workspace is attached that this session may ${effect}`,
        'Attach a workspace first',
      )
    case 'setting': {
      const roots = (scopeRoots(scope, effect) ?? []).map(quote).join(', ')
      return denied(
        `${name} is outside the files of this session, which may ${effect} only under ${roots}`,
        'Use a path there, or ask the person to change the setting for files outside the workspace',
      )
    }
    case 'untold':
      return denied(
        `it cannot be told whether ${name} is a file this session may ${effect}`,
        'Name the path plainly: absolute and without ".."',
      )
    case 'excluded':
      return excludedFailure(use, cause.by, name)
  }
}
