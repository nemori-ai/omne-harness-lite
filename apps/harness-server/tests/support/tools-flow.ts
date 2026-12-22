import { setTimeout as sleep } from 'node:timers/promises'
import { endedRuns } from '../rows/authorization/release-flow-support.ts'
import { toolResults, type ReleaseTree } from './release-tree.ts'

/** One call of Tools, as a scripted model writes it. */
export const toolsCall = (id: string, command: string, params: unknown) => ({
  id,
  tool: 'Tools',
  arguments: JSON.stringify({ command, intent: 'test call', params }),
})

type Message = Readonly<{ role: string; content: unknown }>

const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : JSON.stringify(content)

/** A reminder is a developer message, or on the Messages interface a user message, of one text or several. */
const isReminder = ({ role, content }: Message): boolean => {
  const parts: readonly unknown[] = Array.isArray(content) ? content : [{ text: content }]
  return (
    (role === 'developer' || role === 'user') &&
    parts.every(part => String((part as { text?: unknown }).text).startsWith('Runtime context:'))
  )
}

/**
 * The last message of a model request that a model answers: a tool result or a person's words. The
 * reminders of changed runtime context the session puts after it are passed over.
 */
export function lastMessageOf(body: string): Message | undefined {
  const messages = (JSON.parse(body) as { messages?: Message[] }).messages ?? []
  return messages.findLast(message => !isReminder(message))
}

/** Where the person last spelled a command: on the Messages interface a reminder after it is a user message too. */
export const lastSpelledAt = (messages: readonly Message[], command: RegExp): number =>
  messages.findLastIndex(
    message => message.role === 'user' && command.test(textOf(message.content)),
  )

export type NextCall = Readonly<{ command: string; params: Record<string, unknown> }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The call a Tools answer names while its call is not over (pending, or its slot not yet confirmed): a model copies it. */
export function nextCallOf(text: string): NextCall | undefined {
  try {
    const answer: unknown = JSON.parse(text)
    const next = isRecord(answer) ? answer['next'] : undefined
    return isRecord(next) && typeof next['command'] === 'string' && isRecord(next['params'])
      ? { command: next['command'], params: next['params'] }
      : undefined
  } catch {
    return undefined
  }
}

/** The recovery call the last answer of Tools names: a model copies it to read the result. */
export function recoveryOf(last: Message | undefined) {
  if (last?.role !== 'tool') return undefined
  const texts =
    typeof last.content === 'string'
      ? [last.content]
      : (last.content as { text?: unknown }[]).flatMap(part =>
          typeof part.text === 'string' ? [part.text] : [],
        )
  for (const text of texts) {
    const next = nextCallOf(text)
    if (next !== undefined) return next
  }
  return undefined
}

function pendingReadReference(last: Message | undefined): string | null | undefined {
  if (last?.role !== 'tool') return undefined
  const texts =
    typeof last.content === 'string'
      ? [last.content]
      : Array.isArray(last.content)
        ? last.content.flatMap(part => (typeof part?.text === 'string' ? [part.text] : []))
        : []
  for (const text of texts) {
    try {
      const value: unknown = JSON.parse(text)
      if (
        typeof value === 'object' &&
        value !== null &&
        'kind' in value &&
        value.kind === 'pending'
      ) {
        return 'reference' in value && typeof value.reference === 'string' ? value.reference : null
      }
    } catch {
      /* Other tool text is not a pending read. */
    }
  }
  return undefined
}

/** Reads one original Tools invocation until it settles; never repeats execute. */
export function createToolsRecovery(limit = 40) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('invalid Tools recovery read limit')
  let active: { next: NonNullable<ReturnType<typeof recoveryOf>>; reference: string } | undefined
  let reads = 0
  return (last: Message | undefined): ReturnType<typeof recoveryOf> => {
    const announced = recoveryOf(last)
    if (announced !== undefined) {
      const params = announced.params
      if (
        announced.command !== 'read_result' ||
        typeof params !== 'object' ||
        params === null ||
        !('reference' in params) ||
        typeof params.reference !== 'string'
      )
        throw new Error('Tools recovery is not an original-reference read')
      if (active !== undefined && active.reference !== params.reference)
        throw new Error('Tools recovery changed the original reference')
      active = { next: structuredClone(announced), reference: params.reference }
    } else {
      const pending = pendingReadReference(last)
      if (pending === undefined) {
        active = undefined
        reads = 0
        return undefined
      }
      if (pending === null || active === undefined || pending !== active.reference)
        throw new Error('pending Tools result does not match the original reference')
    }
    if (++reads > limit)
      throw new Error(`original Tools invocation did not settle after ${String(limit)} reads`)
    return structuredClone(active.next)
  }
}

/** What the server warned, each different line once, in the order they first came. */
export const warningsOf = (tree: ReleaseTree) =>
  [
    ...new Set(
      tree.records
        .filter(record => record['signal'] === 'log' && record['level'] !== 'info')
        .map(record => `${String(record['component'])}: ${JSON.stringify(record['fields'])}`),
    ),
  ]
    .slice(-30)
    .join('\n')

/** A read that does not settle within the bound fails with what it last saw and what the server warned. */
export async function settled<T>(
  tree: ReleaseTree,
  what: string,
  read: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + 30_000
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline)
      throw new Error(`${what} did not happen: ${JSON.stringify(value)}\n${warningsOf(tree)}`)
    await sleep(200)
  }
}

/**
 * Runs a journey whose steps name themselves. A journey that does not end within the bound fails
 * with the step it was at and what the server warned, instead of a bare timeout.
 */
export async function journey(
  tree: ReleaseTree,
  limitMs: number,
  body: (at: (step: string) => void) => Promise<void>,
): Promise<void> {
  let current = 'start'
  let timer: ReturnType<typeof setTimeout> | undefined
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`the journey is stuck at: ${current}\n${warningsOf(tree)}`)),
      limitMs,
    )
  })
  try {
    await Promise.race([
      body(step => {
        current = step
      }),
      stuck,
    ])
  } finally {
    clearTimeout(timer)
  }
}

export const lastResult = async (tree: ReleaseTree, session: string, runs: number) =>
  toolResults(await endedRuns(tree, session, runs)).at(-1) ?? ''

type FoundTool = Readonly<{
  name: string
  availability: string
  resident: boolean
  commands: readonly Readonly<{ name: string; summary: string }>[]
  /** The whole entry as written: with a search for what a program can call, its declaration too. */
  text: string
}>
export type Found = Readonly<{
  tools: readonly FoundTool[]
  withheld: readonly Readonly<{ name: string; reason: string }>[]
}>

/** The answer of Tools search as the model reads it: a heading for each tool, its lines indented under it. */
export function foundIn(text: string): Found {
  if (!/^\d+ (programmable )?tools?\b/u.test(text)) throw new Error(`not a search answer: ${text}`)
  const tools = [...text.matchAll(/^(\S+) \(([^\n]*)\)$((?:\n {2}.*)*)/gmu)].map(
    ([entry, name = '', notes = '', body = '']): FoundTool => {
      const count = Number(/^(\d+) commands?\b/u.exec(notes)?.[1] ?? 0)
      const rest = notes.split('; ').slice(1)
      const lines = count === 0 ? [] : body.split('\n').slice(-count)
      return {
        name,
        availability: rest.find(note => !/^(programmable|resident:)/u.test(note)) ?? 'available',
        resident: rest.some(note => note.startsWith('resident:')),
        commands: lines.map(line => ({
          name: line.trim().split(' ')[0] ?? '',
          summary: line.slice(line.lastIndexOf(' - ') + 3),
        })),
        text: entry,
      }
    },
  )
  const withheld = [...text.matchAll(/^(\S+): not callable now, (.+)$/gmu)].map(
    ([, name = '', reason = '']) => ({ name, reason }),
  )
  return { tools, withheld }
}

/** What a request gives the model before the conversation: the system part and the tool declarations. */
export function prefixOf(body: string): string {
  const request = JSON.parse(body) as { messages?: { role: string }[]; tools?: unknown }
  return JSON.stringify({
    system: request.messages?.filter(message => message.role === 'system'),
    tools: request.tools,
  })
}
