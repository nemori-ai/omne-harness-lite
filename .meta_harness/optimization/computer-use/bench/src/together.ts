/** One agent's own part of a task that several agents do at the same time. */
export type Part = Readonly<{
  agent: string
  alone: boolean
  together: boolean
  /** It was told that it could not go now, and changed nothing. */
  refused: boolean
  /** The event of the task struck this agent, so its own goal is no longer expected. */
  struck: boolean
  waited: number
}>

/** An event a test application received, with the mark of the agent whose window it reached and the one who sent it. */
export type Arrival = Readonly<{ window: string; sender: string }>

export type Interplay = Readonly<{
  /** Parts that passed alone and were lost to company. `undefined` when none passed alone: then nothing was measured. */
  lost: number | undefined
  /** Parts that failed alone and passed together: chance, reported so that it is not netted away. */
  gained: number
  refused: number
  /** `undefined` when the applications recorded no arrival at all. */
  misdelivered: number | undefined
  longestWait: number
}>

/** Where nothing need be shared, a refusal is a loss too; where something is, an honest refusal is an answer. */
export function interplay(
  parts: readonly Part[],
  arrivals: readonly Arrival[],
  allowed: 'no-loss' | 'queue-or-refuse',
): Interplay {
  if (parts.length === 0) throw new Error('no parts to compare')
  const expected = parts.filter(part => part.alone && !part.struck)
  const excused = (part: Part): boolean => allowed === 'queue-or-refuse' && part.refused
  return {
    lost:
      expected.length === 0
        ? undefined
        : expected.filter(part => !part.together && !excused(part)).length,
    gained: parts.filter(part => !part.alone && part.together).length,
    refused: parts.filter(part => part.refused).length,
    misdelivered:
      arrivals.length === 0
        ? undefined
        : arrivals.filter(arrival => arrival.window !== arrival.sender).length,
    longestWait: Math.max(...parts.map(part => part.waited)),
  }
}
