// @module-tag slow
// Slow: runs the release tree in process with a local model gateway and waits for a Run to end.
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer } from '../../fixtures/model-gateway.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, pollUntil, sse, type ReleaseTree } from '../../support/release-tree.ts'
import {
  diagnosticsBodyOf,
  modelCallsOf,
  structuredCauseOf,
  untilRunEnded,
} from '../session-diagnostics/support.ts'

const RUN_END_TIMEOUT_MS = 90_000

const unavailable503: GatewayAnswer = {
  status: 503,
  contentType: 'application/json',
  body: JSON.stringify({ error: { message: 'local test gateway: try again', code: 503 } }),
}

function answered(asked: Asked): GatewayAnswer {
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      {
        model: asked.model,
        choices: [{ delta: { content: 'answered on the second dispatch' } }],
      },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]),
  }
}

/** A whole reasoning, sealed by the text that follows it. */
const REASONED = {
  delta: {
    reasoning_details: [
      {
        type: 'reasoning.encrypted',
        id: 'rs_1',
        index: 0,
        data: 'sealed-state',
        format: 'openai-responses-v1',
      },
    ],
  },
}

/** What came first, a whole text, a tool call only half written, then the stream ends inside an event. */
function brokenOff(asked: Asked, ...first: readonly object[]): GatewayAnswer {
  const half = { name: 'Shell', arguments: '{"command"' }
  const events = [
    ...first.map(choice => ({ model: asked.model, choices: [choice] })),
    { model: asked.model, choices: [{ delta: { content: 'the part that arrived' } }] },
    {
      choices: [
        {
          delta: { tool_calls: [{ index: 0, id: 'call-half', type: 'function', function: half }] },
        },
      ],
    },
  ]
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
    breaksOff: true,
  }
}

async function sessionCall(tree: ReleaseTree, operation: string, body: object) {
  const response = await fetch(
    `http://127.0.0.1:${String(tree.port)}/api/session/v2/${operation}`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${savedLoginProof(tree.home)}`,
        'content-type': 'application/json',
        'omne-message-id': `m-in-call-retry-${operation}`,
      },
      body: JSON.stringify({ tenant: savedTenant(tree.home), ...body }),
    },
  )
  return JSON.parse(await response.text()) as { outcome: string; body?: Record<string, unknown> }
}

async function runsOf(tree: ReleaseTree, session: string) {
  const read = await tree.cli(['read-session-diagnostics', '--session', session, '--json'])
  return diagnosticsBodyOf(read)?.runs ?? []
}

const failed503 = expect.objectContaining({
  firstContent: 'none-proven',
  outcome: { kind: 'failed', cause: 'upstream-unavailable', upstreamStatus: '503' },
})

describe('a reply that broke off after content, on the release tree', () => {
  it(
    'keeps what arrived whole, tells the model what was lost, and goes on in a new call to a completed Run',
    { timeout: 180_000 },
    async () => {
      const requests: Asked[] = []
      const exitCode = await onReleaseTree(
        {
          script: ({ index, asked }) => {
            requests.push(asked)
            return index === 0 ? brokenOff(asked) : answered(asked)
          },
        },
        async tree => {
          const session = await tree.startSession('please answer')
          const { run } = await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)

          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
          const calls = modelCallsOf(run)
          expect(
            calls.map(call => call['dispatches']),
            JSON.stringify(calls),
          ).toEqual([
            [
              expect.objectContaining({
                firstContent: 'observed',
                outcome: { kind: 'failed', cause: 'stream-lost', upstreamStatus: null },
              }),
            ],
            [expect.objectContaining({ outcome: expect.objectContaining({ kind: 'completed' }) })],
          ])
          const [, next] = requests
          const from = next?.said.findIndex(said => said.text.includes('the part that arrived'))
          const after = next?.said.slice(from)
          expect(after).toHaveLength(2)
          expect(after?.[0]?.from).toBe('assistant')
          expect(after?.[0]?.calls).toEqual([])
          expect(after?.[1]?.text).toContain('The connection to the model broke off')
          expect(after?.[1]?.text).toContain('were not run: Shell.')
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'goes on where the reasoning was whole and the usage never came: its state is carried back and counted at a ceiling',
    { timeout: 180_000 },
    async () => {
      const asks: Asked[] = []
      const exitCode = await onReleaseTree(
        {
          script: ({ index, asked }) => {
            asks.push(asked)
            return index === 0 ? brokenOff(asked, REASONED) : answered(asked)
          },
        },
        async tree => {
          const session = await tree.startSession('please answer')
          const { run } = await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)
          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
          expect(modelCallsOf(run)).toHaveLength(2)
          expect(asks[1]?.carries('sealed-state')).toBe(true)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})

describe('the in-call retry on the release tree', () => {
  it(
    'a supplier that answers 503 once and then normally: the Run gets its reply from one call with two dispatches',
    { timeout: 180_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script: ({ index, asked }) => (index === 0 ? unavailable503 : answered(asked)) },
        async tree => {
          const session = await tree.startSession('please answer')
          const { run } = await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)

          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
          expect(run['calls'], JSON.stringify(run)).toEqual({ registered: '1', projected: '1' })
          const [call] = modelCallsOf(run)
          expect(call?.['call']).toMatchObject({ kind: 'found', phase: 'settled' })
          expect(call?.['dispatches'], JSON.stringify(call)).toEqual([
            failed503,
            expect.objectContaining({ outcome: expect.objectContaining({ kind: 'completed' }) }),
          ])
          expect(modelCallsOf(run)).toHaveLength(1)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a supplier that keeps answering 503: one call with two dispatches fails the Run with the cause, and a retry by the person starts the next Run',
    { timeout: 240_000 },
    async () => {
      let open = false
      let requests = 0
      const exitCode = await onReleaseTree(
        {
          script: ({ asked }) => {
            requests += 1
            return open ? answered(asked) : unavailable503
          },
        },
        async tree => {
          const session = await tree.startSession('please answer')
          const { run } = await untilRunEnded(tree.cli, session, RUN_END_TIMEOUT_MS)

          expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'failed' })
          expect(structuredCauseOf(run)).toEqual({
            kind: 'no-reply',
            cause: 'upstream-unavailable',
            upstreamStatus: '503',
          })
          expect(run['calls'], JSON.stringify(run)).toEqual({ registered: '1', projected: '1' })
          expect(modelCallsOf(run)).toHaveLength(1)
          expect(modelCallsOf(run)[0]?.['dispatches']).toEqual([failed503, failed503])
          expect(requests).toBe(2)

          const waiting = await pollUntil(
            'the session waits for a person',
            async () => (await sessionCall(tree, 'read-waiting', { session })).body?.['waiting'],
            value => value !== null && value !== undefined,
          )
          open = true
          const retried = await sessionCall(tree, 'retry-run', {
            session,
            controlId: 'retry-1',
            run: (waiting as { run: string }).run,
          })
          expect(retried, JSON.stringify(retried)).toMatchObject({ outcome: 'succeeded' })

          const runs = await pollUntil(
            'the next Run to end',
            () => runsOf(tree, session),
            all => all.length === 2 && all.every(item => item['terminal'] !== null),
          )
          const next = runs.find(item => item['run'] !== run['run'])
          expect(next?.['terminal'], JSON.stringify(next)).toMatchObject({ outcome: 'completed' })
          expect(requests).toBe(3)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
