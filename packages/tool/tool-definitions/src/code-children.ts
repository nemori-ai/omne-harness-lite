import {
  endOfPosition,
  PERSON_TEXT_MAX_BYTES,
  type PersonText,
  type PositionEnd,
  type PositionMedium,
  type ProgramPosition,
  type ProgramTable,
} from '@omne-harness/tool-contract/provider'

/** The id of the block an app draws the calls of a program from, once the records of the call are gone. */
export const CALL_CHILDREN_BLOCK = 'omne.call-children'

/** One call of the program, as it stood when the program was over: the shape the list of `tool/v1` has. */
type KeptChild = Readonly<{
  ordinal: number
  tool: string
  command: string | null
  preview: string
  state: PositionEnd | 'background'
  media?: readonly PositionMedium[]
}>

/** A position that did not end with the program: it was never made, it goes on, or what became of it is not known. */
function stateOf(position: ProgramPosition): KeptChild['state'] {
  if (position.state === 'registered') return 'stopped'
  if (position.state !== 'handed') return endOfPosition(position)
  if (position.background) return 'background'
  return position.stop === 'stopped' ? 'stopped' : 'unknown'
}

const keptOf = (position: ProgramPosition): KeptChild => ({
  ordinal: position.ordinal,
  tool: position.target.name,
  command: position.target.command,
  preview: position.target.preview ?? '',
  state: stateOf(position),
  ...(position.state === 'retained' && position.media !== undefined
    ? { media: position.media }
    : {}),
})

const AROUND_BYTES = 256
/** Of one call in the block: its JSON stands in a JSON string, and a comma follows it. */
const bytesOf = (call: KeptChild) => Buffer.byteLength(JSON.stringify(JSON.stringify(call))) - 1

/** TL-103: the calls of a program for a person, the first ones that fit, and how many more there were. */
export function keptChildren({ positions }: ProgramTable): PersonText | undefined {
  if (positions.length === 0) return undefined
  const calls: KeptChild[] = []
  let left = PERSON_TEXT_MAX_BYTES - AROUND_BYTES
  for (const position of positions) {
    const call = keptOf(position)
    left -= bytesOf(call)
    if (left < 0) break
    calls.push(call)
  }
  return {
    id: CALL_CHILDREN_BLOCK,
    text: JSON.stringify({ calls, more: positions.length - calls.length }),
  }
}
