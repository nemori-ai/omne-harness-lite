import type { FileSource, SourceRead } from '@omne-harness/file-view-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceLandingReadBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import type { WorkspaceAt } from './copies-book.ts'
import { nameOf } from './file-tree.ts'
import { PART_BYTES, readParts } from './file-parts.ts'
import type { Answered, ReadPart } from './file-reads.ts'
import { readRefusal } from './words.ts'

export type LandedFile = WorkspaceLandingReadBody['files'][number]
type Client = Pick<ClientOf<WorkspaceProtocol>, 'read-landed-file'>
type Side = 'before' | 'after'
type Asked = Readonly<{ at: WorkspaceAt; landing: string; path: string; side: Side }>

/** Null: there was no such file on that side. */
export type SideRead =
  | Readonly<{ kind: 'read'; source: FileSource | null }>
  | Readonly<{ kind: 'not-read'; reason: string }>

const GONE = '那时的内容过了保留期，已经清掉了'
const READ_ONLY = { kind: 'read-only', reason: '这是合进来那一刻的样子' } as const

type Part =
  | Extract<Answered<ReadPart>, { kind: 'read' | 'not-read' }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'link'; to: string }>

async function readPart(
  client: Client,
  { at, landing, path, side }: Asked,
  from: number,
  limit: number,
): Promise<Part> {
  const answer = await client['read-landed-file']({
    ...at,
    landing,
    path,
    side,
    from,
    limit,
  }).catch(() => ({ outcome: 'unavailable' }) as const)
  if (answer.outcome === 'not-found') return { kind: 'not-read', reason: GONE }
  if (answer.outcome !== 'succeeded')
    return { kind: 'not-read', reason: readRefusal(answer.outcome) }
  const { body } = answer
  return body.kind === 'file' ? { kind: 'read', value: body } : body
}

function sourceOf(
  asked: Asked,
  facts: Readonly<{ bytes: number; version: string }>,
  read: (from: number, to: number) => Promise<SourceRead>,
): FileSource {
  const { landing, path, side } = asked
  const told = {
    ...facts,
    name: nameOf(path),
    origin: path,
    scriptsOpen: 'reading',
    access: READ_ONLY,
  } as const
  return {
    identity: JSON.stringify(['workspace-landing', landing, side, path]),
    facts: () => told,
    read: (range = { from: 0, to: facts.bytes }) =>
      read(range.from, Math.min(range.to, facts.bytes)),
    watch: () => () => undefined,
  }
}

/** One file as it was before a landing or after it: it never changes, so it is read once and not watched. */
async function readSide(client: Client, asked: Asked): Promise<SideRead> {
  const first = await readPart(client, asked, 0, PART_BYTES)
  if (first.kind === 'not-read') return first
  if (first.kind === 'absent') return { kind: 'read', source: null }
  if (first.kind === 'link') {
    const bytes = new TextEncoder().encode(`链接，指到 ${first.to}\n`)
    const facts = { bytes: bytes.byteLength, version: `link:${first.to}` }
    const read = async (from: number, to: number): Promise<SourceRead> => ({
      kind: 'read',
      bytes: bytes.subarray(from, to),
    })
    return { kind: 'read', source: sourceOf(asked, facts, read) }
  }
  const { value } = first
  const read = async (from: number, to: number): Promise<SourceRead> => {
    const whole = await readParts({ from, to, version: value.version }, async (start, limit) => {
      if (start === 0 && value.part.byteLength >= limit)
        return { kind: 'read', value: { ...value, part: value.part.subarray(0, limit) } }
      const part = await readPart(client, asked, start, limit)
      return part.kind === 'read' || part.kind === 'not-read' ? part : { kind: 'gone' }
    })
    if (whole.kind === 'other-version') return { kind: 'changed' }
    return whole.kind === 'not-read' ? { kind: 'unreadable', reason: whole.reason } : whole
  }
  return { kind: 'read', source: sourceOf(asked, value, read) }
}

export type TwoSides =
  | Readonly<{ kind: 'read'; before: FileSource | null; after: FileSource | null }>
  | Readonly<{ kind: 'not-read'; reason: string }>

/** A file as it was before a landing and after it. One that got another name was at its old one before. */
export async function readBothSides(
  client: Client,
  given: Readonly<{ at: WorkspaceAt; landing: string; file: LandedFile }>,
): Promise<TwoSides> {
  const { file, ...of } = given
  const was = file.how === 'renamed' ? file.from : file.path
  const [before, after] = await Promise.all([
    readSide(client, { ...of, path: was, side: 'before' }),
    readSide(client, { ...of, path: file.path, side: 'after' }),
  ])
  if (before.kind === 'not-read') return before
  if (after.kind === 'not-read') return after
  return { kind: 'read', before: before.source, after: after.source }
}
