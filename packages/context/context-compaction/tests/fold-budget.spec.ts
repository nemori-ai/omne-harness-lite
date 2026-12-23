import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import type { CompactionMessage } from '@omne-harness/message'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import {
  assistantMessage,
  countPlainTokens,
  entry,
  makeInput,
  releaseFrame,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

const ceilingOf = (window: number) =>
  Math.floor((window * DEFAULT_COMPACTION_CONFIGURATION.postCompactionMaxPercent) / 100)

/** A long session: rounds of one rule from a person, then steps that say what they found and read a page. */
function session(rounds: number, steps = 12): Entry[] {
  let at = 0
  return Array.from({ length: rounds }, (_, round) => [
    entry(
      `u_${round}`,
      (at += 1),
      userMessage(`Go on. You must never edit src/limit-${round}.ts, whatever the tests say.`),
    ),
    ...Array.from({ length: steps }, (_step, step) => {
      const callId = `call-${round}-${step}`
      const path = `/repo/src/area-${round}/part-${step}.ts`
      return [
        entry(
          `a_${round}_${step}`,
          (at += 1),
          assistantMessage(
            `Step ${round}.${step}: the cause is in part-${step}; decided to keep retries=${step}.`,
            [{ callId, name: 'edit_file', arguments: { file_path: path } }],
          ),
        ),
        entry(
          `t_${round}_${step}`,
          (at += 1),
          toolMessage(callId, `exit code: 0\n${'const value = compute(input)\n'.repeat(60)}`),
        ),
      ]
    }).flat(),
  ]).flat()
}

const textOf = (message: CompactionMessage) =>
  message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')
const actions = (text: string) => text.match(/^\[e\d+ (?:ASST|ACT)/gmu)?.length ?? 0

async function folded(
  options: Parameters<typeof makeInput>[0],
  inflation = 1,
): Promise<{ text: string; view: string; history: number }> {
  const { request, input } = makeInput({ goalLimit: options.window ?? 100_000, ...options })
  const { outcome } = await runCompaction(request, { inflation })
  if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
  const { message } = outcome
  const byRef = new Map(input.history.entries.map(item => [item.ref, item.represented]))
  const after = input.history.logOrder.slice(input.history.logOrder.indexOf(message.covers.to) + 1)
  const messages = [
    ...message.retained.flatMap(ref => byRef.get(ref) ?? []),
    message,
    ...after.flatMap(ref => byRef.get(ref) ?? []),
  ]
  const history = Math.ceil(countPlainTokens({ system: [], tools: [], messages }) * inflation)
  return { text: textOf(message), view: JSON.stringify(messages), history }
}

describe('what the fold has room for', () => {
  it('does not depend on the frame: the same history folds to the same text under any', async () => {
    const window = 262_144
    const entries = session(24)
    const outputId = entries[0]!.message.id
    const bare = await folded({ entries, window, outputId })
    const framed = await folded({ entries, window, outputId, frame: releaseFrame() })
    expect(framed.text).toBe(bare.text)
    expect(actions(framed.text)).toBeGreaterThan(40)
  })

  it.each([0.6, 1, 1.4, 2.5])(
    'fills its room when it leaves material out, with a meter at %s of the estimate',
    async inflation => {
      const window = 200_000
      const { text, view, history } = await folded(
        { entries: session(60), window, frame: releaseFrame() },
        inflation,
      )
      expect(history).toBeLessThanOrEqual(ceilingOf(window))
      expect(history).toBeGreaterThan(ceilingOf(window) * 0.8)
      expect(actions(text)).toBeGreaterThan(20)
      const rules = new Set(view.match(/never edit src\/limit-\d+\.ts/gu))
      expect(rules.size).toBeGreaterThan(50)
    },
  )

  it('takes what comes after the covered prefix out of the room, and still folds', async () => {
    const window = 200_000
    const entries = session(40)
    const big = Array.from({ length: 6 }, (_, index) =>
      entry(`late_${index}`, 90_000 + index, userMessage('late words '.repeat(700))),
    )
    const barrier = big[0]!.ref
    const { text, history } = await folded({
      entries: [...entries, ...big],
      window,
      barriers: [barrier],
    })
    expect(history).toBeLessThanOrEqual(ceilingOf(window))
    expect(history).toBeGreaterThan(ceilingOf(window) * 0.8)
    expect(actions(text)).toBeGreaterThan(5)
  })

  it('never goes over the ceiling, whatever the session, the window and the meter', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 6, max: 40 }),
        fc.constantFrom(60_000, 128_000, 262_144),
        fc.double({ min: 0.5, max: 3, noNaN: true }),
        async (rounds, window, inflation) => {
          const { request, input } = makeInput({
            entries: session(rounds, 6),
            window,
            goalLimit: window,
            frame: releaseFrame(5),
          })
          const { outcome } = await runCompaction(request, { inflation })
          if (outcome?.kind !== 'completed') {
            expect(outcome?.kind).toBe('cannot-fit')
            return
          }
          const byRef = new Map(input.history.entries.map(item => [item.ref, item.represented]))
          const messages = [
            ...outcome.message.retained.flatMap(ref => byRef.get(ref) ?? []),
            outcome.message,
          ]
          const counted = countPlainTokens({ system: [], tools: [], messages }) * inflation
          expect(Math.ceil(counted)).toBeLessThanOrEqual(ceilingOf(window))
        },
      ),
      { numRuns: 25 },
    )
  })

  it('gives receipts what findings leave: a session of bare calls fills its room too', async () => {
    const window = 200_000
    const entries = Array.from({ length: 900 }, (_, step) => {
      const callId = `bare-${step}`
      const call = { callId, name: 'edit_file', arguments: { file_path: `/repo/src/p-${step}.ts` } }
      return [
        entry(`ba_${step}`, step * 2 + 1, assistantMessage('', [call])),
        entry(`bt_${step}`, step * 2 + 2, toolMessage(callId, `exit code: 0\nline ${step}\n`)),
      ]
    }).flat()
    const { text, history } = await folded({ entries, window })
    expect(history).toBeGreaterThan(ceilingOf(window) * 0.8)
    expect(actions(text)).toBeGreaterThan(150)
  })

  it('keeps protected messages that take more than the part of the kept ones', async () => {
    const window = 200_000
    const held = Array.from({ length: 6 }, (_, index) =>
      entry(`held_${index}`, 80_000 + index, userMessage('held words '.repeat(700))),
    )
    const { view, history } = await folded({
      entries: [...session(30), ...held],
      window,
      protected: held.map(item => item.ref),
    })
    expect(view.match(/held words held words/gu)?.length).toBeGreaterThanOrEqual(6)
    expect(history).toBeLessThanOrEqual(ceilingOf(window))
  })
})
