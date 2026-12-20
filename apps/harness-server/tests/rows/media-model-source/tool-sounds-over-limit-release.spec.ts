// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { bodyOf } from '../../r9/support.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const MODEL = 'openai/gpt-6.3-astra'
/** Three takes a tool gives back, 4.0, 3.0 and 3.5 MB in a request (base64): each fits, together they do not. */
const TAKES = [3_000_000, 2_250_000, 2_625_000] as const
/** The whole-request limit this release tree gives its model records (tests/r9/support.ts). */
const LIMIT = 10_485_760

/** A RIFF wave of exactly `size` bytes, 16 kHz 16-bit mono, its samples drawn from `seed`. */
function wav(size: number, seed: number): Uint8Array {
  const samples = size - 44
  const bytes = new Uint8Array(size)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + samples, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, samples, true)
  let state = seed
  for (let at = 44; at < size; at += 2) {
    state = (state * 1_103_515_245 + 12_345) >>> 0
    view.setInt16(at, (state >>> 20) - 2048, true)
  }
  return bytes
}

type Message = Readonly<{ role: string }>
const SERVING = { model: MODEL, provider: 'OpenAI' }
/** A model that opens the takes one after another, one per request, then answers with words. */
function listening() {
  const received: Parameters<GatewayScript>[0][] = []
  const script: GatewayScript = request => {
    received.push(request)
    const { messages } = JSON.parse(request.body) as { messages: readonly Message[] }
    const opened = messages.filter(message => message.role === 'tool').length
    const call = {
      index: 0,
      id: `call_take_${String(opened)}`,
      type: 'function',
      function: {
        name: 'Files',
        arguments: JSON.stringify({
          command: 'open',
          intent: 'listen to the take',
          params: { path: `take-${String(opened)}.wav` },
        }),
      },
    }
    const said =
      opened >= TAKES.length
        ? { delta: { content: 'heard all three' } }
        : { delta: { tool_calls: [call] } }
    const finish = opened >= TAKES.length ? 'stop' : 'tool_calls'
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...SERVING, choices: [said] },
        { choices: [{ delta: {}, finish_reason: finish }] },
      ]),
    }
  }
  return { received, script }
}

function placed(tree: ReleaseTree, name: string, bytes: Uint8Array): void {
  const directory = join(dirname(tree.storageRoot), 'workspace')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, name), bytes)
}

describe('sounds a tool gave back that together pass the request limit (#2483)', () => {
  it(
    'leaves out the oldest take for the size of the request and goes on, every request within the limit',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const takes = TAKES.map((size, index) => wav(size, index + 1))
      const base64 = takes.map(take => Buffer.from(take).toString('base64'))
      const { received, script } = listening()
      const exitCode = await onReleaseTree({ script, model: MODEL }, async tree => {
        await setModelSwitches(tree, { [MODEL]: true })
        takes.forEach((take, index) => placed(tree, `take-${String(index)}.wav`, take))
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const sent = await tree.cli(['send-input', '--session', session, '--text', 'listen'])
        expect(sent.status, sent.stderr).toBe(0)
        await pollUntil(
          'the Run of the listening to end',
          () => historyOf(tree, session),
          found => found.some(each => each.kind === 'run.terminal'),
        )
        expect(executionFailures(tree.storageRoot)).toEqual([])
      })
      expect(exitCode).toBe(0)
      const carried = received.map(request => base64.map(take => request.rawBody.includes(take)))
      expect(carried).toEqual([
        [false, false, false],
        [true, false, false],
        [true, true, false],
        // The newest kept begin at a cut place: the cell of the two oldest goes whole, as it does for images.
        [false, false, true],
      ])
      expect(received[3]?.rawBody).toContain(
        'A sound a tool gave back was left out of this request',
      )
      for (const request of received)
        expect(Buffer.byteLength(request.rawBody)).toBeLessThanOrEqual(LIMIT)
      expect(base64.reduce((sum, take) => sum + take.length, 0)).toBeGreaterThan(LIMIT)
    },
  )
})
