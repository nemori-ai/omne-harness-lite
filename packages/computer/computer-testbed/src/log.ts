/** One line of a testbed program. `t` is nanoseconds of the machine's raw monotonic clock, one clock for every process. */
export type Line = Readonly<{ t: number; kind: string }> & Readonly<Record<string, unknown>>

export function readLog(text: string): readonly Line[] {
  const lines = text.split('\n').filter(line => line !== '')
  return lines.map((line, at) => {
    const read = JSON.parse(line) as Partial<Line>
    if (typeof read.t !== 'number' || typeof read.kind !== 'string')
      throw new Error(`line ${String(at + 1)} has no moment or no kind`)
    return read as Line
  })
}
