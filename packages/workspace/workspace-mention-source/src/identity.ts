import {
  mentionSourceName,
  type MentionGiven,
  type MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { relativePath, type InstanceId, type RelativePath } from '@omne-harness/workspace-contract'

export const WORKSPACE_MENTION_SOURCE = mentionSourceName('workspace')

export type Named = Readonly<{ workspace: string; instance: string; path: string | null }>

/** As the interface names an open file: `["workspace", workspace, instance, path]`; without a path, the workspace itself. */
export function namedBy(identity: string): Named | null {
  try {
    const parts: unknown = JSON.parse(identity)
    if (!Array.isArray(parts) || !parts.every(part => typeof part === 'string')) return null
    const [kind, workspace, instance, path = null, ...more] = parts as string[]
    return kind !== WORKSPACE_MENTION_SOURCE ||
      workspace === undefined ||
      instance === undefined ||
      more.length > 0
      ? null
      : { workspace, instance, path }
  } catch {
    return null
  }
}

const isWithin = (path: string | null, within: string | null): boolean =>
  within === null || path === within || path?.startsWith(`${within}/`) === true

/** What git keeps for itself is told to nobody, however a disk that does not mind the case spells it. */
export const isOfGit = (path: string): boolean =>
  path.split('/').some(segment => segment.toLowerCase() === '.git')

export function rootOf(
  { roots }: Pick<MentionGiven, 'roots'>,
  named: Named,
): MentionRoot | undefined {
  if (named.path !== null && isOfGit(named.path)) return undefined
  return roots.find(
    root =>
      root.workspace === named.workspace &&
      root.instance === named.instance &&
      isWithin(named.path, root.within),
  )
}

export const identityOf = (
  { workspace, instance }: Pick<MentionRoot, 'workspace' | 'instance'>,
  path: string | null,
): string =>
  JSON.stringify([WORKSPACE_MENTION_SOURCE, workspace, instance, ...(path === null ? [] : [path])])

/** The directory a root stands for, from the root of its instance. */
export const topOf = ({ within }: MentionRoot): RelativePath =>
  relativePath(within ?? '.') ?? ('.' as RelativePath)

/** A path of the instance as seen from a directory of it; null when it is not below that. */
export function below(directory: RelativePath, path: string): string | null {
  if (directory === '.') return path
  return path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : null
}

export const joined = (directory: RelativePath, path: string): RelativePath =>
  (directory === '.' ? path : `${directory}/${path}`) as RelativePath

export const at = ({ instance }: MentionRoot): InstanceId => instance as InstanceId

/** What of a root is told of by another that lies deeper, or is the same directory and comes before. */
export function toldElsewhere(
  root: MentionRoot,
  roots: readonly MentionRoot[],
): readonly RelativePath[] {
  const top = topOf(root)
  const index = roots.indexOf(root)
  return roots.flatMap((other, at) => {
    if (other.directory === root.directory) return at < index ? [top] : []
    return other.directory.startsWith(`${root.directory}/`)
      ? [joined(top, other.directory.slice(root.directory.length + 1))]
      : []
  })
}
