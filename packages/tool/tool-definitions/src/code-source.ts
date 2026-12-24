import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/json-text'
import type { ProgramFunction, ProgramTools } from '@omne-harness/tool-contract'
import { oneProblem } from './argument-check.ts'
import type { Failed } from './program-side.ts'
import type { Arguments } from './protocol.ts'
import type { AnsweredFailure } from './code-summary.ts'
import { utf8Length } from './text.ts'

const READ = 'Files.read'

/** The program of this call, and the line that names the file it came from when it came from one. */
export type ProgramSource = Readonly<{ source: string; from: string }>
const text = (value: string): JsonValue => ({ kind: 'string', value })
const member = (value: JsonValue | null, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

const reported = (text: string): Failed => ({ failure: { kind: 'reported', text } })
const unreadable = (path: string, why: string): Failed =>
  reported(`Code execute did not run: the program ${JSON.stringify(path)} was not read. ${why}`)
const tooLarge = (at: string, size: string, limit: number): Failed => ({
  failure: {
    kind: 'invalid',
    problems: oneProblem(
      at,
      size,
      `a program is at most ${String(limit)} bytes; put data in a file it reads, or split it`,
    ),
  },
})

/** Exactly one of `code` and `path`; what else was given is answered as a usage error. */
export function pickedSource(
  args: Arguments,
): Readonly<{ code: string }> | Readonly<{ path: string }> | Failed {
  const code = args.optionalText('code')
  const path = args.optionalText('path')
  if (code !== undefined && path === undefined) return { code }
  if (path !== undefined && code === undefined) return { path }
  const got = code === undefined ? 'neither' : 'both'
  const takes = 'one of the two gives the program'
  return { failure: { kind: 'invalid', problems: oneProblem('code and path', got, takes) } }
}

/** Read once at position 0 by a call of the program: same admission and files scope as any call. */
export async function loadProgram(
  path: string,
  tools: ProgramTools,
  functions: readonly ProgramFunction[],
  limit: number,
  answered: Map<number, AnsweredFailure>,
): Promise<ProgramSource | Failed> {
  if (!functions.some(one => one.entry === READ))
    return unreadable(
      path,
      `${READ} is not among the tools a program can call now; give the program in code.`,
    )
  const given = await tools.call({
    ordinal: 0,
    entry: READ,
    arguments: {
      kind: 'object',
      entries: [
        { key: 'path', value: text(path) },
        { key: 'limit_bytes', value: { kind: 'number', lexeme: String(limit + 1) } },
      ],
    },
  })
  if (given.kind === 'failure') {
    answered.set(0, { entry: READ, failure: given.failure })
    return unreadable(path, given.failure.message)
  }
  const body = member(given.value, 'text')
  const whole = member(given.value, 'eof')
  if (body?.kind !== 'string') return unreadable(path, 'The file gave no text.')
  if (whole?.kind !== 'boolean' || !whole.value || utf8Length(body.value) > limit)
    return tooLarge('path', `a file of more than ${String(limit)} bytes`, limit)
  const digest = createHash('sha256').update(body.value).digest('hex')
  return { source: body.value, from: `program: ${path} sha256:${digest}\n` }
}

export function givenProgram(code: string, limit: number): ProgramSource | Failed {
  const size = utf8Length(code)
  return size > limit
    ? tooLarge('code', `${String(size)} bytes`, limit)
    : { source: code, from: '' }
}
