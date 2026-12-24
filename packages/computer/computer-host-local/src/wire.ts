import type { WindowPicture } from '@omne-harness/computer-contract'

/** The version both ends must name; `computer-helper` sends its own with `ready`. */
export const PROTOCOL = 7

export type HelperMessage =
  | Readonly<{ event: 'ready'; protocol: number; token: string; boxed?: readonly string[] }>
  /** The first word on the line the pictures come by. */
  | Readonly<{ event: 'pictures'; protocol: number; token: string }>
  | Readonly<{ event: 'picture'; window: string; bytes: Uint8Array } & Omit<WindowPicture, 'bytes'>>
  | Readonly<{ event: 'over'; window: string }>
  | Readonly<{ event: 'pressed'; lock: string }>
  | Readonly<{ event: 'lift'; locks: readonly string[] }>
  | Readonly<{ event: 'touched'; batch: string; number: number; what: string }>
  | Readonly<{ ask: number; answer: unknown; bytes?: Uint8Array }>
  | Readonly<{ ask: number; failed: string }>

type Line = Readonly<Record<string, unknown>>
const EVENTS: ReadonlySet<unknown> = new Set([
  'ready',
  'pictures',
  'picture',
  'over',
  'pressed',
  'lift',
  'touched',
])

/** Says nothing of the text itself: it may be what is on the screen, and the error goes to a log. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('not JSON')
  }
}

function lineOf(text: string): Line {
  const line = parsed(text)
  if (typeof line !== 'object' || line === null) throw new Error('not an object')
  return line as Line
}

function messageOf(line: Line, bytes: Uint8Array | undefined): HelperMessage {
  if (EVENTS.has(line['event'])) return { ...line, ...(bytes && { bytes }) } as HelperMessage
  if (typeof line['ask'] !== 'number') throw new Error('no question it answers')
  if (typeof line['failed'] === 'string') return { ask: line['ask'], failed: line['failed'] }
  const answer = { ask: line['ask'], answer: line['answer'] }
  return bytes === undefined ? answer : { ...answer, bytes }
}

/** Reads what the helper sends: one JSON object a line, and after a line that counts bytes, those bytes. */
export class HelperReader {
  private readonly heard: (message: HelperMessage) => void
  private pending: Buffer[] = []
  private size = 0
  private awaiting: Readonly<{ line: Line; bytes: number }> | undefined

  constructor(heard: (message: HelperMessage) => void) {
    this.heard = heard
  }

  /** Throws on what is not of this protocol: the line is of no use after that. */
  push(chunk: Buffer): void {
    this.pending.push(chunk)
    this.size += chunk.length
    if (this.awaiting === undefined ? chunk.includes(10) : this.size >= this.awaiting.bytes)
      this.drain()
  }

  private drain(): void {
    let rest = Buffer.concat(this.pending)
    for (;;) {
      if (this.awaiting !== undefined) {
        const { line, bytes } = this.awaiting
        if (rest.length < bytes) break
        this.awaiting = undefined
        this.heard(messageOf(line, new Uint8Array(rest.subarray(0, bytes))))
        rest = rest.subarray(bytes)
      }
      const end = rest.indexOf(10)
      if (end < 0) break
      const line = lineOf(rest.toString('utf8', 0, end))
      rest = rest.subarray(end + 1)
      if (typeof line['bytes'] === 'number') this.awaiting = { line, bytes: line['bytes'] }
      else this.heard(messageOf(line, undefined))
    }
    this.pending = rest.length === 0 ? [] : [rest]
    this.size = rest.length
  }
}
