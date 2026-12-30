import type { MadeCall } from './calls.ts'

/** What a tool call was, in the terms of who judges or keeps what it did. */
export type CallReading = Readonly<{
  tool: string
  command: string | null
  path: string | null
  exit: number | null
  writes: boolean
  output: string
}>

/** The Files commands that change what is on disk. */
const FILE_WRITES: ReadonlySet<string> = new Set(['write', 'edit', 'patch', 'delete', 'mkdir'])
const EXIT = /^completed exit=(\{[^\n]*\}) duration_ms=/mu

type Fields = Readonly<Record<string, unknown>>
const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {}
const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** The exit code a one-shot Shell run reports in its result; null when it reports none. */
export function exitOf(result: string): number | null {
  const found = EXIT.exec(result)
  if (found === null) return null
  try {
    const exit = fieldsOf(JSON.parse(found[1] ?? ''))
    return exit['kind'] === 'code' && typeof exit['code'] === 'number' ? exit['code'] : null
  } catch {
    return null
  }
}

/** What a Files call put on disk, as its arguments give it: the result of such a call is a receipt and shows none of it. */
function writtenOf(command: string | null, params: Fields): string | null {
  if (command === 'write') return textOf(params['text'])
  if (command === 'edit') return textOf(params['new_text'])
  if (command !== 'patch' || !Array.isArray(params['edits'])) return null
  return params['edits'].map(edit => textOf(fieldsOf(edit)['new_text']) ?? '').join('\n')
}

const wroteFile = (command: string | null, result: string): boolean =>
  command !== null && FILE_WRITES.has(command) && result.startsWith('done')

function pathOf(params: Fields): string | null {
  const [first] = Array.isArray(params['edits']) ? params['edits'] : []
  return textOf(params['path']) ?? textOf(fieldsOf(first)['path'])
}

/** What a tool call of this release was, in the terms whoever reads the history afterwards uses: the tools here are the release's own.
 * The result of a call of another tool is often a receipt, so its reading carries the arguments it was called with. */
export function describeCall({ tool, arguments: given, result }: MadeCall): CallReading {
  const args = fieldsOf(given)
  const command = textOf(args['command'])
  const params = 'params' in args ? fieldsOf(args['params']) : args
  const name = command === null ? tool : `${tool} ${command}`
  if (tool === 'Shell') {
    const script = command === 'execute' ? textOf(params['script']) : null
    const exit = exitOf(result)
    return { tool: name, command: script, path: null, exit, writes: false, output: result }
  }
  if (tool !== 'Files') {
    const output = `arguments ${JSON.stringify(params)}\n${result}`
    return { tool: name, command: null, path: pathOf(params), exit: null, writes: false, output }
  }
  const writes = wroteFile(command, result)
  const output = (writes ? writtenOf(command, params) : null) ?? result
  return { tool: name, command: null, path: pathOf(params), exit: null, writes, output }
}
