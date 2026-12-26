import type { MentionThing } from '@omne-harness/session-contract'
import type { MentionRoot } from '@omne-harness/session-cordis-contract/cordis'
import type { FileThing, RelativePath } from '@omne-harness/workspace-contract'
import { below, identityOf, topOf } from './identity.ts'

const KINDS = { file: '文件', directory: '目录', link: '链接' } as const
const ICONS = { file: 'file', directory: 'folder', link: 'link' } as const

type Placed = Pick<MentionRoot, 'workspace' | 'instance' | 'name'>
type More = Partial<MentionThing>

export function workspaceThing(
  root: Placed & Partial<Pick<MentionRoot, 'within'>>,
  directory: string,
  more: More = {},
): MentionThing {
  return {
    identity: identityOf(root, root.within ?? null),
    version: null,
    shown: `@${root.name}`,
    name: root.name,
    kind: '工作区',
    icon: 'folder',
    directory,
    workspace: root.name,
    match: null,
    why: null,
    opens: true,
    isIgnored: false,
    isLink: false,
    ...more,
  }
}

export function fileThing(
  root: MentionRoot,
  path: RelativePath,
  kind: FileThing['kind'],
  more: More = {},
): MentionThing {
  const seen = below(topOf(root), path) ?? path
  const cut = seen.lastIndexOf('/')
  const name = seen.slice(cut + 1)
  return {
    ...workspaceThing(root, seen.slice(0, Math.max(cut, 0))),
    identity: identityOf(root, path),
    shown: `@${name}`,
    name,
    kind: KINDS[kind],
    icon: ICONS[kind],
    opens: kind === 'directory',
    isLink: kind === 'link',
    ...more,
  }
}

/** A name that another workspace has too, or may have, is written with that of its own. */
export const named = (thing: MentionThing, isElsewhere: boolean): MentionThing =>
  isElsewhere ? { ...thing, shown: `@${thing.workspace ?? ''}/${thing.name}` } : thing
