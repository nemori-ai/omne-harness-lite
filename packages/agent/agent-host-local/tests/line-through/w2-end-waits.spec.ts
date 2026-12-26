// @module-tag slow
import type {
  AgentPoint,
  EnabledExtension,
  ExtensionInvocationResult,
  SystemExtensions,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { afterEach, describe, expect, it } from 'vitest'
import { entriesOf } from './loop-world.ts'
import { openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const digest = `sha256:${'0'.repeat(64)}`
const member = (name: string): EnabledExtension => {
  const implementation = { owner: 'test', record: name, revision: '1', digest }
  return {
    declaration: { name, power: 'veto', position: 'before_terminal' },
    implementation,
  } as unknown as EnabledExtension
}
const PASSED: ExtensionInvocationResult = { kind: 'output', value: { kind: 'observed' } }
const NO_CONCLUSION = {
  kind: 'invocationUnresolved',
  start: { kind: 'unknown' },
  recovery: { owner: 'test', record: 'waits', revision: '1', digest },
} as unknown as ExtensionInvocationResult

function beforeTheEnd(
  names: readonly string[],
  answer: (name: string, passage: string) => ExtensionInvocationResult,
) {
  const members = names.map(member)
  const asked: { name: string; passage: string }[] = []
  const port: SystemExtensions<unknown> = {
    read: async ({ position }: { position: AgentPoint }) =>
      succeed(members.filter(item => item.declaration.position === position)),
    resolve: async ({ passage }: never) => {
      const { declaration, implementation, id } = passage as {
        declaration: { name: string }
        implementation: never
        id: string
      }
      return succeed({
        implementation,
        invoke: async () => {
          asked.push({ name: declaration.name, passage: id })
          return answer(declaration.name, id)
        },
      })
    },
  } as unknown as SystemExtensions<unknown>
  return { port, asked }
}

describe('a run whose end a member has no conclusion on', () => {
  it('takes the input that came meanwhile, asks again at the next end, and ends', async () => {
    let settled = false
    const { port, asked } = beforeTheEnd(['waits', 'after'], name =>
      name === 'waits' && !settled ? NO_CONCLUSION : PASSED,
    )
    const w = await openW2World({
      model: ({ index }) => ({ parts: [replyText(`reply-${index}`, 'done')], reason: 'stop' }),
      systemExtensions: port,
    })
    worlds.push(w)
    await w.createSession('end-waits')
    await w.accept('in-1', 'do it')
    await w.until(() => asked.length >= 1, 10_000)
    const execution = await w.execution()
    expect(asked.every(({ name }) => name === 'waits')).toBe(true)

    await w.accept('in-2', 'one thing more')
    await w.until(() => w.modelCalls.length === 2, 10_000)
    settled = true
    await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)

    expect(w.modelCalls).toHaveLength(2)
    expect(w.endedRuns()).toHaveLength(1)
    const entries = await entriesOf(w, execution)
    expect(entries.filter(({ kind }) => kind === 'finished')).toHaveLength(1)
    const passages = [...new Set(asked.map(({ passage }) => passage))]
    expect(passages).toHaveLength(3)
  }, 60_000)
})
