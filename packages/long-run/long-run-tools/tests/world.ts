import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { createLongRuns, type Deps } from '@omne-harness/long-run'
import { createWorld, LINE, TENANT } from '@omne-harness/long-run/testing'
import type { ToolDecision } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  deriveDefinition,
  ToolCallError,
  type CallFailure,
  type CheckpointedToolExecutor,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { attachLongRun, bindLongRun, createLongRunAuthor, longRunToolModule } from '../src/index.ts'
import { askingExecutor } from '../src/running.ts'

const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}
export const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

export function author(construction: object = { resultMaxBytes: 65_536 }) {
  const created = createLongRunAuthor(json(construction))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const asset = { name: 'LongRun', adoption: longRunToolModule.executor }
  const definition = deriveDefinition({ asset, requiredCapabilities: [] }, created.ok.facts)
  return { registration, definition }
}

export type Card = Readonly<{
  cardId: string
  title: string
  description: string
  declineConsequence: string
  options: readonly Readonly<{ id: string; label: string }>[]
}>
export type Ended =
  | Readonly<{ text: string }>
  | Readonly<{ failure: CallFailure }>
  | Readonly<{
      cards: readonly Card[]
      closed: string
      answer(response: ToolDecision<unknown>): Promise<Ended>
    }>

type Plain = Readonly<{ execute(args: unknown, env: null, context: unknown): Promise<string> }>

/** The tool as a call reaches it, over the real books in memory. */
export function world(more: Partial<Deps> = {}) {
  const outside = createWorld()
  const { longRuns, telling } = createLongRuns({ ...outside.deps, ...more })
  const { registration, definition } = author()
  let made = 0

  function segmentOf(call: string): ToolSegmentContext {
    const signal = new AbortController().signal
    const context = { signal } as unknown as ToolSegmentContext
    const bound = bindLongRun({
      tenant: TENANT,
      call,
      reference: `ref-${call}`,
      longRuns: () => longRuns,
      context: async () => ({ caller: outside.caller, session: LINE }),
      now: outside.deps.clock.now,
    })
    attachLongRun({ context, limits: {}, finish: async () => {} } as never, bound)
    return context
  }

  async function run(command: string, params: unknown): Promise<Ended> {
    made += 1
    const context = segmentOf(`call-${String(made)}`)
    const operation = registration.operations.find(([name]) => name === command)?.[1]
    if (operation?.author.kind !== 'ordinary') throw new Error(command)
    const text = JSON.stringify({ command, params, intent: 'test' })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in cut) throw new Error(JSON.stringify(cut.failure))
    const read = operation.author.parameters.parse(cut.ok)
    if ('failure' in read) return { failure: read.failure as unknown as CallFailure }
    if (command !== 'record' && command !== 'wait') {
      const executor = operation.author.executor as unknown as Plain
      try {
        return { text: await executor.execute(read.ok, null, context) }
      } catch (error) {
        if (error instanceof ToolCallError) return { failure: error.failure as CallFailure }
        throw error
      }
    }
    // The registration runs these only from a checkpointed binding, which is what this stands for.
    const waits = askingExecutor as unknown as CheckpointedToolExecutor<unknown, string, null>
    const first = await waits.initial(read.ok, null, context)
    if ('failure' in first) return { failure: first.failure }
    if (first.ok.kind === 'completed') return { text: first.ok.value }
    if (first.ok.kind !== 'suspended') throw new Error(command)
    const { state, wait, closedResult } = first.ok
    const { questions } = JSON.parse(writeJsonText(wait.request)) as { questions: Card[] }
    return {
      cards: questions,
      closed: closedResult ?? '',
      async answer(response) {
        const second = await waits.resume({ checkpoint: state, response }, null, context)
        if ('failure' in second) return { failure: second.failure }
        if (second.ok.kind !== 'completed') throw new Error(command)
        return { text: second.ok.value }
      },
    }
  }
  return { ...outside, longRuns, telling, run }
}

const answering = (answer: object): ToolDecision<unknown> => ({
  kind: 'answer',
  value: { answers: [answer] },
})
export const picks = (cardId: string, optionId: string) =>
  answering({ cardId, kind: 'selection', optionId })
export const writes = (cardId: string, text: string) => answering({ cardId, kind: 'text', text })
export const skips = (cardId: string) => answering({ cardId, kind: 'no-answer' })

export function textOf(ended: Ended): string {
  if (!('text' in ended)) throw new Error(JSON.stringify(ended))
  return ended.text
}
export function askedOf(ended: Ended) {
  if (!('cards' in ended)) throw new Error(JSON.stringify(ended))
  return ended
}
