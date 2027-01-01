import {
  endOfPosition,
  PERSON_TEXT_MAX_BYTES,
  previewedLine,
  type PersonText,
  type PositionEnd,
  type PositionMedium,
  type ProgramPosition,
  type ProgramTable,
} from '@omne-harness/tool-contract/provider'
import type { ProgramCallFailureKind } from '@omne-harness/tool-contract'
import { toldOf, type AnsweredFailure } from './code-summary.ts'

/** The id of the block an app draws the calls of a program from, once the records of the call are gone. */
export const CALL_CHILDREN_BLOCK = 'omne.call-children'

/** One call of the program, as it stood when the program was over. `preview` null: words the history has nowhere else are not kept. */
type KeptChild = Readonly<{
  ordinal: number
  tool: string
  command: string | null
  preview: string | null
  state: PositionEnd | 'background'
  media?: readonly PositionMedium[]
}>

/** Which previews only repeat what the call of the program itself says, word for word. */
export class WrittenPreviews {
  private readonly cut = new Set<string>()
  private readonly written: string

  constructor(written: string) {
    this.written = written
  }

  note(text: string): void {
    const { line, preview } = previewedLine(text)
    if (preview !== line && this.written.includes(line)) this.cut.add(preview)
  }

  holds(preview: string): boolean {
    return this.written.includes(preview) || this.cut.has(preview)
  }
}

const ENDS: Readonly<Record<ProgramCallFailureKind, PositionEnd>> = {
  denied: 'denied',
  unsupported: 'failed',
  invalid: 'failed',
  limit: 'failed',
  unavailable: 'failed',
  failed: 'failed',
  interrupted: 'stopped',
  'no-response': 'unknown',
  unknown: 'unknown',
}

/** By the word the summary goes by. Where nobody told: it was never made, it goes on, or it is not known. */
function stateOf(
  position: ProgramPosition,
  answered: AnsweredFailure | undefined,
): KeptChild['state'] {
  const told = toldOf(position, answered)
  if (told !== undefined) return ENDS[told.kind]
  if (position.state === 'registered') return 'stopped'
  if (position.state !== 'handed') return endOfPosition(position)
  if (position.background) return 'background'
  return position.stop === 'stopped' ? 'stopped' : 'unknown'
}

type Seen = Readonly<{
  failures: ReadonlyMap<number, AnsweredFailure>
  previews: Pick<WrittenPreviews, 'holds'>
}>

function keptOf(position: ProgramPosition, { failures, previews }: Seen): KeptChild {
  const { ordinal, target } = position
  const { name: tool, command, preview = '' } = target
  return {
    ordinal,
    tool,
    command,
    preview: previews.holds(preview) ? preview : null,
    state: stateOf(position, failures.get(ordinal)),
    ...(position.state === 'retained' && position.media !== undefined
      ? { media: position.media }
      : {}),
  }
}

/** A call that was refused before it had a position is one of the program's calls all the same. */
function unplacedIn({ positions }: ProgramTable, { failures, previews }: Seen): KeptChild[] {
  const placed = new Set(positions.map(({ ordinal }) => ordinal))
  return [...failures].flatMap(([ordinal, { entry, failure, preview = '' }]) => {
    const [tool = entry, command = null] = entry.split('.')
    const kept = previews.holds(preview) ? preview : null
    return placed.has(ordinal)
      ? []
      : [{ ordinal, tool, command, preview: kept, state: ENDS[failure.kind] }]
  })
}

const AROUND_BYTES = 256
/** Of one call in the block: its JSON stands in a JSON string, and a comma follows it. */
const bytesOf = (call: KeptChild) => Buffer.byteLength(JSON.stringify(JSON.stringify(call))) - 1

/** TL-103: the calls of a program for a person, the first ones that fit, and how many more there were. */
export function keptChildren(table: ProgramTable, seen: Seen): PersonText | undefined {
  const made = [
    ...table.positions.map(position => keptOf(position, seen)),
    ...unplacedIn(table, seen),
  ].sort((left, right) => left.ordinal - right.ordinal)
  if (made.length === 0) return undefined
  const calls: KeptChild[] = []
  let left = PERSON_TEXT_MAX_BYTES - AROUND_BYTES
  for (const call of made) {
    left -= bytesOf(call)
    if (left < 0) break
    calls.push(call)
  }
  return {
    id: CALL_CHILDREN_BLOCK,
    text: JSON.stringify({ calls, more: made.length - calls.length }),
  }
}
