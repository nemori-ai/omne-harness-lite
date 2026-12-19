import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message, type MessageId } from '@omne-harness/message'
import {
  projectReplay,
  type ReplayBinding,
  type ReplayProjectionInput,
} from '@omne-harness/model-contract/provider'

const seen = { toHuman: true, toModel: true }
const hidden = { toHuman: false, toModel: true }
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
const idOf = (n: number) =>
  `msg_${'q'.repeat(20)}${LETTERS[Math.floor(n / 26) % 26]}${LETTERS[n % 26]}` as MessageId

function built(value: unknown): Message {
  const judged = judgeMessage(value)
  if (!('ok' in judged)) throw new Error(`fixture message: ${JSON.stringify(judged)}`)
  return judged.ok
}
const user = (n: number) =>
  built({
    id: idOf(n),
    role: 'user',
    blocks: [{ kind: 'text', id: `u-${n}`, visibility: seen, text: `question ${n}` }],
  })
const reply = (n: number, scope: string, format: string, prefix: string | undefined) =>
  built({
    id: idOf(n),
    role: 'assistant',
    blocks: [
      { kind: 'thinking', id: `k-${n}`, visibility: seen, text: 'thought' },
      {
        kind: 'reasoning_state',
        id: `s-${n}`,
        visibility: hidden,
        payload: { kind: 'string', value: `state ${n}` },
        pairs: [`k-${n}`],
      },
      { kind: 'text', id: `t-${n}`, visibility: seen, text: 'answer' },
    ],
    replay: { scope, format, at: [1], ...(prefix === undefined ? {} : { prefix }) },
  })

type Seen = Readonly<{ unaccepted: ReadonlySet<MessageId>; omitted: ReadonlySet<unknown> }>
const ACCEPTS = ['A']
const FORMATS = new Set(['f1'])

function project(messages: readonly Message[], binding: ReplayBinding, at: Seen) {
  const input: ReplayProjectionInput = {
    messages,
    declaration: { produces: 'A', accepts: ACCEPTS, foreignThinking: 'omit' },
    formats: FORMATS,
    off: false,
    unaccepted: at.unaccepted,
    omitted: block => at.omitted.has(block),
    system: [{ kind: 'text', text: 'You are the coding agent.' }],
    tools: [{ name: 'Shell', schema: { type: 'object' } }],
    binding,
  }
  return projectReplay(input)
}

/** One step of a session: a question, then a reply marked with the prefix it was produced on. */
type Step = Readonly<{
  scope: 'A' | 'B'
  format: 'f1' | 'f2'
  mark: 'produced' | 'none' | 'other'
  refuse: readonly number[]
  omit: readonly number[]
}>
const step: fc.Arbitrary<Step> = fc.record({
  scope: fc.constantFrom('A', 'A', 'A', 'B'),
  format: fc.constantFrom('f1', 'f1', 'f1', 'f2'),
  mark: fc.constantFrom('produced', 'produced', 'produced', 'none', 'other'),
  refuse: fc.array(fc.nat({ max: 20 }), { maxLength: 2 }),
  omit: fc.array(fc.nat({ max: 20 }), { maxLength: 2 }),
})

type Moment = Readonly<{ history: readonly Message[]; at: Seen }>

/**
 * Plays the steps: before each reply the receiver may come to refuse earlier replies and the
 * dispatch may leave out earlier questions, only ever more of them; the reply records the prefix
 * of the request that produced it. Returns the history and what held after each step.
 */
function play(steps: readonly Step[], binding: ReplayBinding): readonly Moment[] {
  const history: Message[] = []
  const unaccepted = new Set<MessageId>()
  const omitted = new Set<unknown>()
  const moments: Moment[] = []
  steps.forEach((each, index) => {
    const replies = history.filter(message => message.role === 'assistant')
    const questions = history.filter(message => message.role === 'user')
    for (const pick of each.refuse) {
      const refused = replies[pick % Math.max(replies.length, 1)]
      if (refused !== undefined) unaccepted.add(refused.id)
    }
    for (const pick of each.omit) {
      const question = questions[pick % Math.max(questions.length, 1)]
      const block = question?.blocks[0]
      if (block !== undefined) omitted.add(block)
    }
    history.push(user(2 * index))
    const at: Seen = { unaccepted: new Set(unaccepted), omitted: new Set(omitted) }
    const produced = project(history, binding, at).prefix
    const prefix =
      each.mark === 'produced' ? produced : each.mark === 'other' ? 'h:x.s:x.t:x.p:x' : undefined
    history.push(reply(2 * index + 1, each.scope, each.format, prefix))
    moments.push({ history: [...history], at })
  })
  return moments
}

const carriedOf = (moment: Moment, binding: ReplayBinding): ReadonlySet<MessageId> =>
  new Set(
    project(moment.history, binding, moment.at)
      .treatments.filter(treatment => treatment.continuable)
      .map(treatment => treatment.message),
  )

describe('a reasoning state is carried exactly when the receiver can use it', () => {
  it('carries it when the receiver knows it, has not refused it on this chain, and for a binding receiver the wire before it is unchanged', () => {
    fc.assert(
      fc.property(
        fc.array(step, { minLength: 1, maxLength: 8 }),
        fc.constantFrom<ReplayBinding>('prefix', 'none'),
        (steps, binding) => {
          const last = play(steps, binding).at(-1)
          if (last === undefined) return
          const { history, at } = last
          const treatments = project(history, binding, at).treatments
          history.forEach((message, index) => {
            if (message.role !== 'assistant' || message.replay === undefined) return
            const known =
              ACCEPTS.includes(message.replay.scope) && FORMATS.has(message.replay.format)
            const before = project(history.slice(0, index), binding, at).prefix
            const unchanged = binding === 'none' || message.replay.prefix === before
            const usable = known && !at.unaccepted.has(message.id) && unchanged
            const treatment = treatments.find(each => each.message === message.id)
            expect(treatment?.continuable).toBe(usable)
          })
        },
      ),
      { numRuns: 300 },
    )
  })

  it('never carries again on a chain what it once left out: the receiver refuses more and the dispatch leaves out more, never less', () => {
    fc.assert(
      fc.property(
        fc.array(step, { minLength: 2, maxLength: 8 }),
        fc.constantFrom<ReplayBinding>('prefix', 'none'),
        fc.nat(),
        (steps, binding, cut) => {
          const moments = play(steps, binding)
          const earlier = moments[cut % (moments.length - 1)]
          const later = moments.at(-1)
          if (earlier === undefined || later === undefined) return
          const before = carriedOf(earlier, binding)
          const after = carriedOf(later, binding)
          for (const message of earlier.history)
            if (after.has(message.id)) expect(before.has(message.id)).toBe(true)
        },
      ),
      { numRuns: 300 },
    )
  })

  it('says why it left out a reasoning state the receiver refused', () => {
    const history = [user(0), reply(1, 'A', 'f1', undefined)]
    const refused = idOf(1)
    const projection = project(history, 'none', {
      unaccepted: new Set([refused]),
      omitted: new Set(),
    })
    expect(projection.treatments).toMatchObject([{ message: refused, continuable: false }])
    expect(projection.diagnostics).toMatchObject([{ message: refused, reason: 'unaccepted' }])
  })

  it('keeps the prefix of a history with nothing left out as it was before blocks could be left out', () => {
    const history = [user(0), reply(1, 'A', 'f1', undefined), user(2)]
    const none = project(history, 'prefix', { unaccepted: new Set(), omitted: new Set() }).prefix
    const without = projectReplay({
      messages: history,
      declaration: { produces: 'A', accepts: ACCEPTS, foreignThinking: 'omit' },
      formats: FORMATS,
      off: false,
      unaccepted: new Set(),
      system: [{ kind: 'text', text: 'You are the coding agent.' }],
      tools: [{ name: 'Shell', schema: { type: 'object' } }],
      binding: 'prefix',
    }).prefix
    expect(none).toBe(without)
    const leftOut = history[0]?.blocks[0]
    const changed = project(history, 'prefix', {
      unaccepted: new Set(),
      omitted: new Set([leftOut]),
    })
    expect(changed.prefix).not.toBe(none)
  })
})
