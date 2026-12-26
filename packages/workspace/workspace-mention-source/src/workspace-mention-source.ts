import { join } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { quotedName, type Mention } from '@omne-harness/session-contract'
import { identityOf, namedBy, rootOf, topOf, type Named } from './identity.ts'
import { COMPARED_BYTES, located } from './locating.ts'
import { movedFrom } from './moved.ts'
import type { MentionPorts } from './ports.ts'
import { searched } from './searching.ts'
import { inside, shelf } from './shelf.ts'
import type {
  FoundMention,
  MentionGiven,
  MentionRoot,
  MentionSource,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  relativePath,
  STILL_CHANGING,
  type FilesAnswer,
  type InstanceId,
} from '@omne-harness/workspace-contract'

const GRACE_MS = 200
const UNREAD = Object.freeze({
  kind: 'unavailable' as const,
  diagnostic: 'it cannot be read now',
})
const GONE = Object.freeze({ kind: 'gone' as const })

type Here = Extract<FoundMention, { kind: 'here' }>
const DIRECTORY = 'directory'
const LINK = 'link'
const here = (version: string | null, more: Partial<Here> = {}): Here => ({
  kind: 'here',
  version,
  isChanged: false,
  ...more,
})
const UNSURE = Object.freeze({ isUnsure: true })

/** What is no longer there and what no file tool would read are not told apart. */
function missed(answer: Exclude<FilesAnswer<unknown>, { kind: 'read' }>): FoundMention {
  switch (answer.kind) {
    case 'absent':
    case 'not-permitted':
    case 'refused':
      return GONE
    default:
      return UNREAD
  }
}

const comparedTo = (mention: Mention, now: string, lines?: number): Here =>
  here(now, {
    ...(mention.version === null ? UNSURE : { isChanged: mention.version !== now }),
    ...(lines !== undefined && { lines }),
  })

/** How it stands with it since it was pointed at, and what of that nobody looked at. */
function sinceThen({ lines }: Mention, found: Here): string {
  const isUncounted = lines !== undefined && found.lines === undefined && found.noted !== DIRECTORY
  if (found.noted === DIRECTORY) return ''
  if (found.isUnsure === true && isUncounted)
    return '没有核它有多少行，也没有核它点名之后变没变过。'
  const said: string[] = []
  if (found.isUnsure === true) said.push('没有核它点名之后变没变过。')
  if (found.isChanged)
    said.push(lines === undefined ? '点名之后变过。' : '点名之后变过，行号按点名那一刻算。')
  if (isUncounted) said.push('没有核它现在有多少行。')
  else if (lines !== undefined && lines.to > found.lines!)
    said.push(`现在只有 ${String(found.lines)} 行。`)
  return said.join('')
}

function toldOf({ path }: Named, root: MentionRoot, mention: Mention, found: Here): string {
  const parts = [`工作区 ${quotedName(root.name)}`]
  if (path === null) {
    parts.push(`根目录 ${quotedName(root.directory)}`)
    if (root.isMain) parts.push('主工作区')
    parts.push(root.isWritable ? '能写' : '只读')
    return `${parts.join('，')}。`
  }
  const isDirectory = found.noted === DIRECTORY
  const below = root.within === null ? path : path.slice(root.within.length + 1)
  parts.push(
    quotedName(isDirectory ? `${path}/` : path),
    `完整路径 ${quotedName(join(root.directory, below))}`,
  )
  if (isDirectory) parts.push('一个目录')
  if (found.noted === LINK) parts.push('一个链接，文件工具不读链接本身')
  const { lines } = mention
  if (lines !== undefined && !isDirectory)
    parts.push(`第 ${String(lines.from)} 到 ${String(lines.to)} 行`)
  return `${parts.join('，')}。${sinceThen(mention, found)}`
}

/** `late` aborts a little after `signal` does, while the work goes on. */
async function withGrace<T>(
  signal: AbortSignal,
  work: (late: AbortSignal) => Promise<T>,
): Promise<T> {
  const late = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const wait = () => {
    timer = setTimeout(() => late.abort(), GRACE_MS)
  }
  signal.addEventListener('abort', wait, { once: true })
  if (signal.aborted) wait()
  try {
    return await work(late.signal)
  } finally {
    signal.removeEventListener('abort', wait)
    clearTimeout(timer)
  }
}

function directoryOf(given: Pick<MentionGiven, 'roots'>, identity: string) {
  const name = namedBy(identity)
  const root = name === null ? undefined : rootOf(given, name)
  if (name === null || root === undefined) return undefined
  const directory = name.path === null ? topOf(root) : relativePath(name.path)
  return directory === null ? undefined : { root, directory }
}

/** What is in the workspaces of a session, to point at. It looks as the session, in the roots the session gives and nowhere else. */
export function workspaceMentionSource<P>(ports: MentionPorts<P>): MentionSource<P> {
  async function look(
    { principal, tenant, roots, signal }: MentionGiven<P>,
    named: Named,
    mention: Mention,
  ): Promise<FoundMention> {
    const { workspace, instance } = named
    const path = named.path === null ? null : relativePath(named.path)
    const reads = ports.files()
    if (reads === undefined) return { kind: 'unavailable', diagnostic: 'no files can be read now' }
    const parsed = workspaceCodec.parse(workspace)
    if (!parsed.ok || path === null) return GONE
    const access = { principal, tenant }
    const at = { workspace: parsed.value, instance: instance as InstanceId, path }
    const looked = await reads.look(access, at)
    if (looked.kind !== 'read') {
      const answer = missed(looked)
      if (answer.kind !== 'gone') return answer
      // Looked for whatever the reason, so that the time it takes does not tell which it was.
      const movedTo = await movedFrom(ports, { principal, tenant, signal }, at)
      const isTold = looked.kind === 'absent' && movedTo !== null
      return isTold && rootOf({ roots }, { ...named, path: movedTo }) !== undefined
        ? { kind: 'gone', movedTo: identityOf(named, movedTo) }
        : GONE
    }
    const file = looked.value
    if (file.kind === 'link') return here(null, { ...UNSURE, noted: LINK })
    if (file.kind === 'directory') return here(null, { noted: DIRECTORY })
    if (file.bytes > COMPARED_BYTES) {
      const readable = await ports.names()?.readable(access, at, [path])
      if (readable?.kind !== 'read') return readable === undefined ? UNREAD : missed(readable)
      if (!readable.value.has(path)) return GONE
      return file.version === undefined ? here(null, UNSURE) : comparedTo(mention, file.version)
    }
    if (file.version !== undefined && mention.lines === undefined)
      return comparedTo(mention, file.version)
    const range = {
      from: 0,
      bytes: 1,
      ...(mention.lines !== undefined && { countsLines: true as const }),
    }
    const read = await reads.read(access, at, range, signal)
    if (read.kind === 'unavailable' && read.diagnostic === STILL_CHANGING) return here(null, UNSURE)
    if (read.kind !== 'read') return missed(read)
    return comparedTo(mention, read.value.version, read.value.lines)
  }
  return {
    title: '工作区里的东西',
    icon: 'folder',
    async find(given, asked) {
      const [files, names] = [ports.files(), ports.names()]
      if (files === undefined || names === undefined) throw new Error('no files can be read now')
      const within = asked.within === null ? null : directoryOf(given, asked.within)
      if (within === undefined) return { things: [] }
      const withinMs = await ports.withinMs(given)
      const signal = AbortSignal.any([given.signal, AbortSignal.timeout(withinMs)])
      return withGrace(signal, async late => {
        const looking = { ...given, signal, late }
        if (asked.words.trim() !== '') {
          const { attachable } = ports
          return searched({ files, names, attachable, given: looking, asked, within })
        }
        return within === null
          ? shelf({ files, names }, looking, asked)
          : inside({ files, names }, looking, within.root, within.directory, asked.after)
      })
    },
    locate: (given, at) => located(ports, given, at),
    async check(given, mention) {
      const named = namedBy(mention.identity)
      if (named === null || rootOf(given, named) === undefined) return GONE
      return named.path === null ? here(null) : look(given, named, mention)
    },
    write(given, mention, found) {
      const named = namedBy(mention.identity)
      const root = named === null ? undefined : rootOf(given, named)
      if (named === null || root === undefined) throw new Error('it is in no root of the session')
      return toldOf(named, root, mention, found)
    },
  }
}
