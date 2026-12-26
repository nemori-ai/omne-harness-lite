import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { TenantId } from '@omne-harness/public-contract'
import type { BodyOf } from '@omne-harness/sdk/core'
import { sessionProtocol, type SessionProtocol } from '@omne-harness/session-protocol'
import type { CallResult, Link } from './link.ts'

export type SentMention = NonNullable<
  BodyOf<SessionProtocol['operations']['send-input']>['mentions']
>[number]
type Reference = Readonly<{
  written: string
  path: string
  lines?: Readonly<{ from: number; to: number }>
}>
type Thing = Pick<SentMention, 'source' | 'identity' | 'version' | 'shown'>

const WITH_LINES = /^(?<path>.+):(?<from>\d+)(?:-(?<to>\d+))?$/su

const kindAt = (path: string): 'file' | 'directory' | null => {
  const stat = statSync(path, { throwIfNoEntry: false })
  return stat === undefined ? null : stat.isDirectory() ? 'directory' : 'file'
}

function referenceOf(written: string): Reference | Readonly<{ usage: string }> {
  const { path = '', from, to = from } = WITH_LINES.exec(written)?.groups ?? {}
  if (from === undefined || kindAt(resolve(written)) !== null)
    return { written, path: resolve(written) }
  const lines = { from: Number(from), to: Number(to) }
  const isRange = Number.isSafeInteger(lines.to) && lines.from >= 1 && lines.to >= lines.from
  if (!isRange) return { usage: `${written} names no lines of a file: they are counted from 1` }
  const place = resolve(path)
  return kindAt(place) === 'directory'
    ? { usage: `${path} is a directory and has no lines` }
    : { written, path: place, lines }
}

function linesText(lines: Reference['lines']): string {
  if (lines === undefined) return ''
  const { from, to } = lines
  return from === to ? `:${String(from)}` : `:${String(from)}-${String(to)}`
}

export type Refused = Readonly<{ refused: string; answer: CallResult }>
export type Mentioned = Readonly<{ mentions: readonly SentMention[] }>

/** Asks what each reference is in the workspaces of the session. The first that is nothing there stops it. */
export async function mentionsOf(
  link: Link,
  target: Readonly<{ tenant: TenantId; session: string }>,
  written: readonly string[],
  newId: () => string,
): Promise<Mentioned | Refused | Readonly<{ usage: string }>> {
  const references: Reference[] = []
  for (const each of written) {
    const reference = referenceOf(each)
    if ('usage' in reference) return reference
    references.push(reference)
  }
  const mentions: SentMention[] = []
  for (const { written: name, path, lines } of references) {
    const answer = await link.call(
      sessionProtocol,
      'locate-mention',
      { ...target, at: { path } },
      newId(),
    )
    if (answer.kind !== 'response' || answer.outcome !== 'succeeded')
      return { refused: `it cannot be told where ${name} is; the input was not sent`, answer }
    const { thing } = answer.body as { thing: Thing | null }
    if (thing === null) {
      const refused = `${name} is in no workspace of the session, or is not there; the input was not sent`
      return { refused, answer }
    }
    const { source, identity, version, shown } = thing
    mentions.push({
      source,
      identity,
      version,
      shown: `${shown}${linesText(lines)}`,
      by: 'person',
      at: null,
      drafted: false,
      ...(lines !== undefined && { lines }),
    })
  }
  return { mentions }
}

const WHY: Readonly<Record<string, string>> = {
  gone: 'it is not there any more, or the session may not see it',
  'no-source': 'the server knows nothing of its kind now',
  unavailable: 'it cannot be checked now; try again later',
}

/** What the server said of the reference it did not take, if it was one. */
export function refusedMention(result: CallResult, written: readonly string[]): string | null {
  if (result.kind !== 'response' || result.outcome !== 'invalid') return null
  const { refused } = result.body as { refused?: { mention: number; why: string } }
  const name = refused === undefined ? undefined : written[refused.mention]
  if (refused === undefined || name === undefined) return null
  return `${name} was not taken: ${WHY[refused.why] ?? refused.why}; the input was not taken`
}
