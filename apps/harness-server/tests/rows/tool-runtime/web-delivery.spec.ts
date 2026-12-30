// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { releasePlugins as cordis } from '../../support/release-plugins.ts'
import { runServe, type S0Record } from '../../../src/run.ts'
import { exaResult, exaResults, startExaStub } from '../../fixtures/exa-stub.ts'
import { startModelGateway, type GatewayScript } from '../../fixtures/model-gateway.ts'
import { PAGE_BODY_MARKER, PAGE_TITLE_MARKER, startWebPages } from '../../fixtures/web-pages.ts'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
} from '../../r9/support.ts'
import { entriesOf, readHistoryPage, savedClients } from '../../support/protocol-clients.ts'
import { connectable, until } from '../../support/listening.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

const release: unknown = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
)

const FINAL = 'MARKER-web-delivery-final'
const HIT_URL = 'https://results.example.test/MARKER-web-delivery-hit'

const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

type Call = Readonly<{ id: string; arguments: string }>

const webCallsThenText =
  (calls: readonly Call[], requests: Asked[]): GatewayScript =>
  ({ index, asked }) => {
    requests.push(asked)
    const call = calls[index]
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse(
        call !== undefined
          ? [
              {
                model: asked.model,
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: call.id,
                          type: 'function',
                          function: { name: 'Web', arguments: call.arguments },
                        },
                      ],
                    },
                  },
                ],
              },
              { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
            ]
          : [
              { model: asked.model, choices: [{ delta: { content: FINAL } }] },
              { choices: [{ delta: {}, finish_reason: 'stop' }] },
            ],
      ),
    }
  }

function withHistoryKinds(layer: unknown): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'session-access'
        ? {
            ...op,
            config: {
              ...op.config,
              historyKinds: [
                'message.user',
                'message.assistant',
                'message.tool',
                'run.started',
                'run.terminal',
              ],
            },
          }
        : op,
    ),
  }
}

type Entry = Readonly<{ kind: string; payload: Record<string, unknown> }>
const blocksOf = (entry: Entry | undefined): readonly Record<string, unknown>[] =>
  ((entry?.payload['message'] as { blocks?: Record<string, unknown>[] } | undefined)?.blocks ??
    []) as readonly Record<string, unknown>[]
const resultText = (entry: Entry | undefined): string =>
  blocksOf(entry)
    .slice(1)
    .map(block => String(block['text'] ?? ''))
    .join('')

async function turnOnRelease(calls: readonly Call[], exaKey: string) {
  const requests: Asked[] = []
  const dir = newScratch('web-delivery-')
  const port = await freePort()
  const home = join(dir.base, 'home')
  const controller = new AbortController()
  const records: S0Record[] = []
  const stderr: string[] = []
  const gateway = await startModelGateway(webCallsThenText(calls, requests))
  gateway.trustInProcess()
  const exa = await startExaStub(() => exaResults([exaResult('Hit', HIT_URL, 'Hit excerpt')]))
  exa.trustInProcess()
  const finished = runServe({
    distribution: release,
    operator: withHistoryKinds(
      operatorLayer({
        storageRoot: dir.storageRoot,
        port,
        modelRoute: gateway.url,
        exaEndpoint: exa.url,
      }),
    ),
    plugins: { ...cordis },
    stateRoot: dir.stateRoot,
    stop: controller.signal,
    readinessTimeoutMs: READINESS_TIMEOUT_MS,
    shutdownDeadlineMs: 5000,
    write: record => records.push(record),
    stderr: line => stderr.push(line),
  })
  let stopped = false
  try {
    await Promise.race([
      until(() => connectable('127.0.0.1', port), 'the server to listen', 120_000),
      finished.then(result => {
        throw new Error(
          `release stopped before listening: ${JSON.stringify({ result, stderr, startup: records.filter(record => record.kind === 'startup-result'), records: records.slice(-12) })}`,
        )
      }),
    ])
    const cli = (args: readonly string[], credential?: string) =>
      runOmne({
        args: [...args],
        home,
        server: `http://127.0.0.1:${String(port)}`,
        cwd: dir.base,
        ...(credential === undefined ? {} : { credential }),
      })
    const credential = 'erin-pw-web02-7c3e'
    expect((await cli(['register', '--login-identifier', 'erin'], credential)).status).toBe(0)
    expect((await cli(['login', '--login-identifier', 'erin'], credential)).status).toBe(0)
    const target = await cli([
      'setting',
      'set',
      'Exa',
      'target',
      '--value',
      JSON.stringify(exa.url),
    ])
    expect(target.status, target.stderr).toBe(0)
    const set = await cli(['setting', 'set', 'Exa', 'apiKey'], exaKey)
    expect(set.status, set.stderr).toBe(0)
    const created = await cli([
      'create-session',
      '--definition',
      'general-purpose',
      '--model',
      'anthropic/claude-sonnet-5.6',
    ])
    expect(created.status, created.stderr).toBe(0)
    const session = String(bodyOf(created)['session'])
    const sent = await cli(['send-input', '--session', session, '--text', 'read the fixture page'])
    expect(sent.status, sent.stderr).toBe(0)
    const clients = savedClients(port, home)
    const readHistory = () => readHistoryPage(clients, savedTenant(home), session)
    let history = await readHistory()
    for (
      const end = Date.now() + 120_000;
      Date.now() < end &&
      !(history.outcome === 'succeeded' && entriesOf(history).some(e => e.kind === 'run.terminal'));
      await sleep(500)
    )
      history = await readHistory()
    expect(history.outcome, JSON.stringify(history)).toBe('succeeded')
    controller.abort('test: stop')
    stopped = true
    const result = await finished
    const unsettled = records.filter(record => record.kind === 'shutdown-result')
    expect(result.exitCode, JSON.stringify(unsettled)).toBe(0)
    return { entries: entriesOf(history), requests, exaRequests: exa.requests() }
  } finally {
    if (!stopped) controller.abort('test: stop')
    await finished.catch(() => undefined)
    await exa.close()
    await gateway.close()
    dir.remove()
  }
}

const shown = (blocks: readonly unknown[]) =>
  blocks.filter(
    block => (block as { visibility?: { toHuman?: boolean } }).visibility?.toHuman !== false,
  )

describe('the Web meta tool on the release tree (web-meta-tool slice 02)', () => {
  it(
    'the model sees Web, fetch returns the local page as Markdown, search sends the configured key and returns the hit, and the Run completes',
    { timeout: 240_000 },
    async () => {
      const pages = await startWebPages()
      const exaKey = `exa-delivery-${randomBytes(12).toString('hex')}`
      try {
        const { entries, requests, exaRequests } = await turnOnRelease(
          [
            {
              id: 'call_web_fetch',
              arguments: JSON.stringify({ command: 'fetch', params: { url: pages.pageUrl } }),
            },
            {
              id: 'call_web_search',
              arguments: JSON.stringify({ command: 'search', params: { query: 'omne harness' } }),
            },
          ],
          exaKey,
        )
        expect(requests.length).toBe(3)
        expect(requests[0]!.tool('Web')).toBeDefined()
        expect(entries.map(entry => entry.kind)).toEqual([
          'message.user',
          'run.started',
          'message.assistant',
          'message.tool',
          'message.assistant',
          'message.tool',
          'message.assistant',
          'run.terminal',
        ])
        expect(blocksOf(entries[2])).toMatchObject([{ kind: 'tool_call', name: 'Web' }])
        expect(blocksOf(entries[3])[0]).toMatchObject({
          kind: 'tool_result',
          callId: 'call_web_fetch',
        })
        const fetched = resultText(entries[3])
        expect(
          fetched.startsWith(
            `done Web fetch url=${pages.pageUrl} media_type=text/html truncated=false\n`,
          ),
        ).toBe(true)
        expect(fetched).toContain(`# ${PAGE_TITLE_MARKER}`)
        expect(fetched).toContain(PAGE_BODY_MARKER)
        expect(fetched).toContain('[external data begins')
        expect(fetched).not.toContain('alert(')
        expect(pages.requests()).toEqual(['GET'])
        expect(requests[1]!.transcript).toContain(PAGE_BODY_MARKER)
        expect(blocksOf(entries[5])[0]).toMatchObject({
          kind: 'tool_result',
          callId: 'call_web_search',
        })
        const searched = resultText(entries[5])
        expect(
          searched.startsWith('done Web search query="omne harness" results=1\n'),
          searched,
        ).toBe(true)
        expect(searched).toContain(`url=${HIT_URL}`)
        expect(searched).toContain('Hit excerpt')
        expect(exaRequests.map(request => request.apiKey)).toEqual([exaKey])
        expect(requests.some(asked => asked.carries(exaKey))).toBe(false)
        expect(JSON.stringify(entries)).not.toContain(exaKey)
        // What the person sees is the final text; a reply on Responses also keeps a hidden reasoning state.
        expect(shown(blocksOf(entries[6]))).toMatchObject([{ kind: 'text', text: FINAL }])
        expect(entries[7]?.payload['terminal']).toMatchObject({ outcome: 'completed' })
      } finally {
        await pages.close()
      }
    },
  )
})
