import { sandboxLines } from './sandbox-lines.ts'

/** A Shell call's result as a person reads it: how it ended, what the sandbox did, then only what the command wrote. */
export type ShellResult = Readonly<{
  exit: number | null
  signal: string | null
  durationMs: number | null
  sandbox: readonly string[]
  output: string
}>

const HEAD = /^(done|unknown) (?:process=\{[^\n]*\} )?output_mode=/u
const ENDING = /^completed exit=(\{.*\}) duration_ms=(\d+)$/u
const UNKNOWN_ENDING = /^unknown reason=\S+ observed_duration_ms=(\d+)$/u
const SECTION = /^(stdout|stderr|terminal) facility_gaps=\S* discarded_observed_bytes=\d+$/u

type Exit = Readonly<{ exit: number | null; signal: string | null }>

function exitOf(text: string): Exit | null {
  try {
    const exit = JSON.parse(text) as Readonly<{ kind?: unknown; code?: unknown; signal?: unknown }>
    if (exit.kind === 'code' && typeof exit.code === 'number')
      return { exit: exit.code, signal: null }
    if (exit.kind === 'signal' && typeof exit.signal === 'string')
      return { exit: null, signal: exit.signal }
    return null
  } catch {
    return null
  }
}

/** The streams the result holds, each after its own header line, in the order written. */
function outputOf(lines: readonly string[]): string {
  const streams: string[][] = []
  for (const line of lines) {
    if (SECTION.test(line)) streams.push([])
    else streams.at(-1)?.push(line)
  }
  return streams
    .map(stream => stream.join('\n').replace(/\n+$/u, ''))
    .filter(text => text !== '')
    .join('\n')
}

/** Reads the envelope Shell writes around a command's output; null when the text is not one. */
export function shellResult(text: string): ShellResult | null {
  const lines = text.split('\n')
  if (!HEAD.test(lines[0] ?? '')) return null
  const ending = lines[1] ?? ''
  const completed = ENDING.exec(ending)
  const unknown = completed === null ? UNKNOWN_ENDING.exec(ending) : null
  if (completed === null && unknown === null) return null
  const exit = completed === null ? { exit: null, signal: null } : exitOf(completed[1]!)
  if (exit === null) return null
  const around = lines.findIndex(line => SECTION.test(line))
  const duration = completed?.[2] ?? unknown?.[1]
  return {
    ...exit,
    durationMs: duration === undefined ? null : Number(duration),
    sandbox: sandboxLines(around < 0 ? lines : lines.slice(0, around)),
    output: outputOf(lines),
  }
}
