// @module-tag slow
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayAnswer } from '../../fixtures/model-gateway.ts'
import { onReleaseTree, sse } from '../../support/release-tree.ts'
import { noisePng } from '../media-access/support.ts'
import { modelCallsOf, untilRunEnded } from '../session-diagnostics/support.ts'

const RUN_END_TIMEOUT_MS = 90_000
const MODEL = 'anthropic/claude-sonnet-5.6'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'upstream-refusals-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A picture no coding makes much smaller. */
function noise(name: string): string {
  const file = join(root, name)
  writeFileSync(file, noisePng(700, 700))
  return file
}

const answered = (asked: Asked): GatewayAnswer => ({
  status: 200,
  contentType: 'text/event-stream',
  body: sse([
    { model: asked.model, choices: [{ delta: { content: '看过了。' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]),
})
const refused = (
  status: number,
  error_type: string,
  headers?: Readonly<Record<string, string>>,
): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify({ error: { code: status, message: 'no', metadata: { error_type } } }),
  ...(headers === undefined ? {} : { headers }),
})

describe('an upstream that does not take a request, on the release tree', () => {
  it(
    'too large: the same call goes again with its oldest media left out, and the next call starts at that size',
    { timeout: 240_000 },
    async () => {
      const carried: number[] = []
      const exitCode = await onReleaseTree(
        {
          model: MODEL,
          script: ({ asked }) => {
            if (!asked.said.some(said => said.text.includes('看看'))) return answered(asked)
            carried.push(asked.media.length)
            return asked.media.length > 1 ? refused(413, 'payload_too_large') : answered(asked)
          },
        },
        async tree => {
          const session = await tree.startSession('先说一声')
          await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)
          const say = async (text: string, ...files: readonly string[]) => {
            const attached = files.flatMap(file => ['--attach', file])
            const sent = await tree.cli([
              'send-input',
              '--session',
              session,
              '--text',
              text,
              ...attached,
            ])
            expect(sent.status, sent.stderr + sent.stdout).toBe(0)
            return untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)
          }
          const { run } = await say('看看这两张', noise('a.png'), noise('b.png'))
          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
          expect(carried).toEqual([2, 1])
          const [call] = modelCallsOf(run)
          expect(call?.['dispatches'], JSON.stringify(call)).toEqual([
            expect.objectContaining({
              outcome: { kind: 'failed', cause: 'input-over-limit', upstreamStatus: '413' },
            }),
            expect.objectContaining({ outcome: expect.objectContaining({ kind: 'completed' }) }),
          ])
          const next = await say('再看看')
          expect(next.run['terminal']).toMatchObject({ outcome: 'completed' })
          expect(carried).toEqual([2, 1, 1])
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'busy, asking for a wait: the call goes again no sooner than that, and the Run completes',
    { timeout: 240_000 },
    async () => {
      const at: number[] = []
      const exitCode = await onReleaseTree(
        {
          script: ({ asked }) => {
            at.push(performance.now())
            return at.length === 1
              ? refused(429, 'rate_limit_exceeded', { 'retry-after': '3' })
              : answered(asked)
          },
        },
        async tree => {
          const session = await tree.startSession('please answer')
          const { run } = await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)
          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
          expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(3000)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
