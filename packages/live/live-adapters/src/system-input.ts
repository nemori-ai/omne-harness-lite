import { createHash } from 'node:crypto'
import type { IntakeContent } from '@omne-harness/live-contract'
import type { InputSourceName, LiveFrameFact, RoutedInput } from '@omne-harness/session-contract'

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Seen = Readonly<{ toHuman: boolean; toModel: boolean }>

export const BOTH: Seen = { toHuman: true, toModel: true }
export const PEOPLE: Seen = { toHuman: true, toModel: false }
export const MODEL: Seen = { toHuman: false, toModel: true }

export type SystemWords = Readonly<{
  text: string
  seen: Seen
  said: Readonly<Record<string, unknown>>
  contents?: readonly IntakeContent[]
  frame?: LiveFrameFact
  wake?: boolean
}>

const digest = (text: string) => createHash('sha256').update(text).digest('hex')

function kindOf({ mediaType }: IntakeContent): 'image' | 'voice' | 'file' {
  if (mediaType.startsWith('image/')) return 'image'
  return mediaType.startsWith('audio/') ? 'voice' : 'file'
}

/** One input of Live's own: a system reminder with a block for each original, its identities from the identity of the input. */
export function systemInput(
  source: InputSourceName,
  input: Ordinary['input'],
  { text, seen, said, contents = [], frame, wake }: SystemWords,
): Ordinary {
  const id = digest(`live-intake/1:message/${input}`)
  // The first original keeps the block identity an entry of one original always had.
  const medium = contents.map((content, at) => ({
    kind: kindOf(content),
    id: `blk_${digest(at === 0 ? `${id}/medium` : `${id}/medium/${String(at)}`).slice(0, 32)}`,
    visibility: BOTH,
    ref: content,
    transcript: null,
  }))
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility: seen, text }, ...medium],
  } as unknown as Ordinary['message']
  const origin = {
    owner: '@omne-harness/live-adapters',
    record: input,
    revision: '1',
    digest: `sha256:${id}`,
  }
  return {
    kind: 'ordinary',
    input,
    message,
    origin,
    source,
    said,
    ...(frame === undefined ? {} : { frame }),
    ...(wake === undefined ? {} : { wake }),
  }
}
