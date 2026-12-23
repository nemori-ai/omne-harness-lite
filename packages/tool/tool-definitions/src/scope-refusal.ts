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

/** A use of one path: to read or to write it, with all that lies below it when `whole`. */
export type PathUse = Readonly<{ path: string; effect: FileEffect; whole: boolean }>

type Cause =
  | Readonly<{ kind: 'nothing-attached' | 'setting' | 'untold' }>
  | Readonly<{ kind: 'excluded'; by: ExcludedRoot }>

export type ScopeRefusal = PathUse & Readonly<{ cause: Cause }>

function causeOf(scope: FilesScope, { path, effect, whole }: PathUse): Cause | undefined {
  const standing = scopeStanding(scope, effect, path)
  if (standing.kind === 'excluded') return standing
  if (standing.kind === 'outside') {
    const roots = scopeRoots(scope, effect)
    if (roots === undefined) return { kind: 'untold' }
    return { kind: roots.length === 0 ? 'nothing-attached' : 'setting' }
  }
  const by = whole ? excludedBelow(scope, effect, path) : undefined
  return by === undefined ? undefined : { kind: 'excluded', by }
}

/** Why the scope of a call does not let it use a path; undefined: it does. */
export function scopeRefusal(scope: FilesScope, use: PathUse): ScopeRefusal | undefined {
  const cause = causeOf(scope, use)
  return cause === undefined ? undefined : { ...use, cause }
}

const sentence = (text: string) => (text.endsWith('.') ? text.slice(0, -1) : text)

function excludedText({ path, effect }: PathUse, by: ExcludedRoot): Readonly<[string, string]> {
  const root = `root=${JSON.stringify(by.root)}`
  const below = segmentsBelow(by.root, path)
  const holds = below === undefined ? 'the path holds a directory left out of this call: ' : ''
  const why = by.below === 'all' ? by.why : undefined
  if (effect === 'read')
    return ['outsideScope', `${root} ${holds}${sentence(why ?? 'this call may not read there')}`]
  if (by.below === 'all' && by.instead !== undefined) {
    const own = JSON.stringify(join(by.instead, ...(below ?? [])))
    const source = sentence(why ?? 'this is the source your copy was made from')
    return ['sourceOfCopy', `${root} ${holds}${source}; in your copy it is ${own}: change it there`]
  }
  const only = 'this workspace is attached to this session for reference only'
  return ['readOnlyRoot', `${root} ${holds}${sentence(why ?? only)}: read it, change nothing in it`]
}

function causeText(refusal: ScopeRefusal): Readonly<[reason: string, why: string]> {
  const doing = refusal.effect === 'read' ? 'reading' : 'writing'
  switch (refusal.cause.kind) {
    case 'nothing-attached':
      return [
        'outsideScope',
        `no workspace is attached that this session may use for ${doing}: attach one first`,
      ]
    case 'setting':
      return [
        'outsideScope',
        `the setting for files outside the workspace keeps this call from ${doing} there`,
      ]
    case 'untold':
      return ['outsideScope', 'name the path plainly: absolute and without ".."']
    case 'excluded':
      return excludedText(refusal, refusal.cause.by)
  }
}

export function scopeRefusalText(refusal: ScopeRefusal): string {
  const [reason, why] = causeText(refusal)
  return `reason=${reason} path=${JSON.stringify(refusal.path)} effect=${refusal.effect} ${why}`
}
