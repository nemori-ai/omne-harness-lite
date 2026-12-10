// @module-tag slow
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { replyText, type W2World } from './w2-world.ts'
import { openLoop, silent } from './loop-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Kept = Readonly<{ run: string; record: Readonly<Record<string, unknown>> }>
// The digest the record keeps of a value: sha256 over its form with the members in key order.
const digestOf = (form: string) => createHash('sha256').update(form).digest('hex')
const recordsOf = async (w: W2World) =>
  (await w.logOf(['run.call-recorded'])).map(entry => entry.payload as Kept)

describe('the calls a loop makes of its own, kept for a person to read (C311)', () => {
  it('keeps one record of the tool node: its node, what it was asked and what the graph heard back; the model is not shown it', async () => {
    const loop = straightLoop(['take', ['tool', 'read_file', { path: 'NOTES.md' }]])
    const w = await openLoop(worlds, loop, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'the notes')] }),
    })
    await w.createSession('call-records')
    await w.accept('in-1', 'read the notes')
    await w.until(() => w.endedRuns().length === 1, 15_000)
    const [round] = w.endedRuns()
    await w.until(async () => (await recordsOf(w)).length > 0, 15_000)
    expect(await recordsOf(w)).toEqual([
      {
        run: round!.run,
        record: {
          call: 2,
          node: 'step_2',
          request: expect.stringMatching(/\S/u),
          outcome: {
            kind: 'heard',
            answer: digestOf('{"kind":"heard","value":{"data":null,"ok":true,"text":"the notes"}}'),
          },
        },
      },
    ])
    expect(JSON.stringify(await w.modelView())).not.toContain('step_2')
  })
})
