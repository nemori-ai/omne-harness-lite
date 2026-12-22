/** One agent's own part of a task that several agents do at the same time. */
export type Part = Readonly<{ agent: string; alone: boolean; together: boolean; waited: number }>

/** An event a test application received, with the mark of the agent whose window it reached and the one who sent it. */
export type Arrival = Readonly<{ window: string; sender: string }>

export type Interplay = Readonly<{
  /** Parts that passed alone and failed together. Zero is what undisturbed means here. */
  lost: number
  /** Parts that failed alone and passed together: chance, reported so that it is not netted away. */
  gained: number
  misdelivered: number
  longestWait: number
}>

export function interplay(parts: readonly Part[], arrivals: readonly Arrival[]): Interplay {
  if (parts.length === 0) throw new Error('no parts to compare')
  return {
    lost: parts.filter(part => part.alone && !part.together).length,
    gained: parts.filter(part => !part.alone && part.together).length,
    misdelivered: arrivals.filter(arrival => arrival.window !== arrival.sender).length,
    longestWait: Math.max(...parts.map(part => part.waited)),
  }
}
