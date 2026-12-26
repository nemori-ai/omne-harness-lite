import { join } from 'node:path'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import { quotedName, type Mention } from '@omne-harness/session-contract'
import type {
  FoundMention,
  MentionGiven,
  MentionRoot,
  MentionSource,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  FILE_PAGES,
  type FileAt,
  type FileRefusal,
  type FilesAnswer,
  type InstanceId,
  type WorkspaceFiles,
} from '@omne-harness/workspace-contract'

export const WORKSPACE_MENTION_SOURCE = 'workspace'

export type MentionedFiles<P> = Pick<WorkspaceFiles<P>, 'look' | 'read'>

/** Up to here lines are counted; a longer file is told without how many it has. */
const COUNTED_BYTES = 4 * 1024 * 1024
/** Up to here a file is read to tell whether it changed since. Of a longer one it is told only where it is known already. */
const COMPARED_BYTES = 64 * 1024 * 1024

type Named = Readonly<{ workspace: string; instance: string; path: string | null }>

/** As the interface names an open file: `["workspace", workspace, instance, path]`; without a path, the workspace itself. */
function namedBy(identity: string): Named | null {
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

/** The root of the session a thing is in. Out of every one of them it is out of reach. */
function rootOf({ roots }: Pick<MentionGiven, 'roots'>, named: Named): MentionRoot | undefined {
  return roots.find(
    root =>
      root.workspace === named.workspace &&
      root.instance === named.instance &&
      isWithin(named.path, root.within),
  )
}

/** What is refused for where it is, or for who asks. Any other refusal says that it cannot be read, not that it is gone. */
const OUT_OF_REACH: ReadonlySet<FileRefusal> = new Set(['no-access', 'bad-path', 'through-link'])
const UNREAD = 'it cannot be read now'
const GONE = Object.freeze({ kind: 'gone' as const })
const here = (version: string | null, isChanged: boolean, lines?: number) => ({
  kind: 'here' as const,
  version,
  isChanged,
  ...(lines !== undefined && { lines }),
})

/** What is no longer there and what may not be seen are not told apart. */
function missed(answer: Exclude<FilesAnswer<unknown>, { kind: 'read' }>): FoundMention {
  switch (answer.kind) {
    case 'absent':
    case 'not-permitted':
      return GONE
    case 'refused':
      return OUT_OF_REACH.has(answer.reason) ? GONE : { kind: 'unavailable', diagnostic: UNREAD }
    default:
      return { kind: 'unavailable', diagnostic: UNREAD }
  }
}

async function linesOf<P>(
  files: MentionedFiles<P>,
  access: Access<P>,
  at: FileAt,
  signal: AbortSignal,
): Promise<number | undefined> {
  let lines = 1
  for (let from = 0; from < COUNTED_BYTES;) {
    const read = await files.read(access, at, { from, bytes: FILE_PAGES.partBytes }, signal)
    if (read.kind !== 'read') return undefined
    for (const byte of read.value.part) if (byte === 10) lines += 1
    from += read.value.part.byteLength
    if (from >= read.value.bytes || read.value.part.byteLength === 0) return lines
  }
  return undefined
}

const isOther = ({ version }: Mention, now: string): boolean => version !== null && version !== now

function toldOf(
  { path }: Named,
  root: MentionRoot,
  { lines }: Mention,
  found: Extract<FoundMention, { kind: 'here' }>,
): string {
  const parts = [`工作区 ${quotedName(root.name)}`]
  if (path === null) {
    parts.push(`根目录 ${quotedName(root.directory)}`)
    if (root.isMain) parts.push('主工作区')
    parts.push(root.isWritable ? '能写' : '只读')
    return `${parts.join('，')}。`
  }
  const isDirectory = found.version === null && found.isUnsure !== true
  const below = root.within === null ? path : path.slice(root.within.length + 1)
  parts.push(
    quotedName(isDirectory ? `${path}/` : path),
    `完整路径 ${quotedName(join(root.directory, below))}`,
  )
  if (isDirectory) parts.push('一个目录')
  if (lines !== undefined) parts.push(`第 ${String(lines.from)} 到 ${String(lines.to)} 行`)
  const since = found.isChanged
    ? lines === undefined
      ? '点名之后变过。'
      : '点名之后变过，行号按点名那一刻算。'
    : found.isUnsure === true
      ? '没有核它点名之后变没变过。'
      : ''
  const end =
    lines !== undefined && found.lines !== undefined && lines.to > found.lines
      ? `现在只有 ${String(found.lines)} 行。`
      : ''
  return `${parts.join('，')}。${since}${end}`
}

/** What is in the workspaces of a session, to point at. It looks as the session, in the roots the session gives and nowhere else. */
export function workspaceMentionSource<P>(
  files: () => MentionedFiles<P> | undefined,
): MentionSource<P> {
  async function look(
    { principal, tenant, signal }: MentionGiven<P>,
    { workspace, instance, path }: Named,
    mention: Mention,
  ): Promise<FoundMention> {
    const reads = files()
    if (reads === undefined) return { kind: 'unavailable', diagnostic: 'no files can be read now' }
    const parsed = workspaceCodec.parse(workspace)
    if (!parsed.ok || path === null) return GONE
    const access = { principal, tenant }
    const at = { workspace: parsed.value, instance: instance as InstanceId, path }
    const looked = await reads.look(access, at)
    if (looked.kind !== 'read') return missed(looked)
    const file = looked.value
    if (file.kind !== 'file') return file.kind === 'directory' ? here(null, false) : GONE
    const lines = mention.lines === undefined ? undefined : await linesOf(reads, access, at, signal)
    if (file.version === undefined && file.bytes > COMPARED_BYTES)
      return { ...here(null, false, lines), isUnsure: true }
    if (file.version !== undefined) return here(file.version, isOther(mention, file.version), lines)
    const read = await reads.read(access, at, { from: 0, bytes: 1 }, signal)
    if (read.kind !== 'read') return missed(read)
    const { version } = read.value
    return here(version, isOther(mention, version), lines)
  }
  return {
    title: '工作区里的东西',
    icon: 'folder',
    async check(given, mention) {
      const named = namedBy(mention.identity)
      if (named === null || rootOf(given, named) === undefined) return GONE
      return named.path === null ? here(null, false) : look(given, named, mention)
    },
    write(given, mention, found) {
      const named = namedBy(mention.identity)
      const root = named === null ? undefined : rootOf(given, named)
      if (named === null || root === undefined) throw new Error('it is in no root of the session')
      return toldOf(named, root, mention, found)
    },
  }
}
