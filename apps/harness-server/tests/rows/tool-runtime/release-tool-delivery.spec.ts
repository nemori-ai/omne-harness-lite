import { resultsReleased, watchReleasedResults } from './release-material-observation.ts'
// @module-tag slow
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as cordis from '../../../src/cordis.ts'
import { runServe, type S0Record } from '../../../src/run.ts'
import { startModelGateway, type GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
  toolRowsOperatorConfig,
} from '../../r9/support.ts'
import {
  readHistoryFrom,
  readHistoryPage,
  savedClients,
  type ProtocolClients,
} from '../../support/protocol-clients.ts'
import { pollUntil } from '../../support/release-tree.ts'
import { bodyReadingModel } from './body-reading-model.ts'
import { toolRuntimeConfigSchema } from '../../../src/rows/tool-runtime/config.ts'

const release: unknown = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
)

const FINAL = 'MARKER-tool-delivery-final'

const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

const serving = (body: string) => ({
  model: (JSON.parse(body) as { model?: string }).model ?? 'unknown',
})

type Call = Readonly<{ id: string; arguments: string; name?: string }>

const toolsThenText =
  (calls: readonly Call[], seen: string[] = []): GatewayScript =>
  ({ index, body }) => {
    seen.push(body)
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse(
        index === 0
          ? [
              {
                ...serving(body),
                choices: [
                  {
                    delta: {
                      tool_calls: calls.map((call, position) => ({
                        index: position,
                        id: call.id,
                        type: 'function',
                        function: { name: call.name ?? 'Shell', arguments: call.arguments },
                      })),
                    },
                  },
                ],
              },
              { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
            ]
          : [
              { ...serving(body), choices: [{ delta: { content: FINAL } }] },
              { choices: [{ delta: {}, finish_reason: 'stop' }] },
            ],
      ),
    }
  }

function withHistoryKinds(
  layer: unknown,
  construction?: ReturnType<typeof toolRowsOperatorConfig>['construction'],
  maxInlineUtf8Bytes?: number,
): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'tool-records' && maxInlineUtf8Bytes !== undefined
        ? (() => {
            const config = toolRuntimeConfigSchema.parse(op.config)
            return {
              ...op,
              config: {
                ...config,
                configuration: {
                  ...config.configuration,
                  offloading: { ...config.configuration.offloading, maxInlineUtf8Bytes },
                },
              },
            }
          })()
        : op.id === 'tool-bindings' && maxInlineUtf8Bytes !== undefined
          ? (() => {
              const config = op.config as { tools: { replyMaxBytes: number } }
              const replyMaxBytes = Math.min(config.tools.replyMaxBytes, maxInlineUtf8Bytes)
              return { ...op, config: { ...config, tools: { ...config.tools, replyMaxBytes } } }
            })()
          : op.id === 'tool-host' && construction !== undefined
            ? { ...op, config: { construction } }
            : op.id === 'session-access'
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

type AllHistory = Readonly<{ outcome: string; entries: readonly Entry[] }>

async function allHistory(
  clients: ProtocolClients,
  tenant: string,
  session: string,
): Promise<AllHistory> {
  let page = await readHistoryPage(clients, tenant, session)
  const entries: Entry[] = []
  const cursors = new Set<string>()
  for (;;) {
    if (page.outcome !== 'succeeded') return { outcome: page.outcome, entries }
    entries.push(...page.body.entries)
    const cursor = page.body.next
    if (cursor === null) return { outcome: page.outcome, entries }
    expect(cursors.has(cursor), 'history cursor must advance').toBe(false)
    cursors.add(cursor)
    expect(cursors.size).toBeLessThan(128)
    page = await readHistoryFrom(clients, tenant, session, cursor)
  }
}

const blocksOf = (entry: Entry | undefined): readonly Record<string, unknown>[] =>
  ((entry?.payload['message'] as { blocks?: Record<string, unknown>[] } | undefined)?.blocks ??
    []) as readonly Record<string, unknown>[]

// The waits below wait for an event. These bounds only stop a server that never starts or never stops.
const BOUND_MS = 100_000

async function accepting(records: readonly S0Record[], from: number, what: string): Promise<void> {
  const started = await pollUntil(
    `${what} to report its startup`,
    () => records.slice(from).find(record => record.kind === 'startup-result'),
    record => record !== undefined,
  )
  if (started?.['accepting'] !== true)
    throw new Error(`${what} did not start accepting: ${JSON.stringify(started)}`)
}

async function turnOnRelease(
  script: GatewayScript,
  shellResultMaxBytes?: number,
  checkRelease: 'inline' | 'offloaded' | null = null,
  reopenLimit?: number,
) {
  const dir = newScratch('tool-delivery-')
  const port = await freePort()
  const home = join(dir.base, 'home')
  let controller = new AbortController()
  const records: S0Record[] = []
  const stderr: string[] = []
  const gateway = await startModelGateway(script)
  gateway.trustInProcess()
  const { construction } = toolRowsOperatorConfig({ storageRoot: dir.storageRoot })
  const start = (maxInlineUtf8Bytes?: number) =>
    runServe({
      distribution: release,
      operator: withHistoryKinds(
        operatorLayer({ storageRoot: dir.storageRoot, port, modelRoute: gateway.url }),
        shellResultMaxBytes === undefined
          ? undefined
          : {
              ...construction,
              Shell: { ...construction.Shell, resultMaxBytes: shellResultMaxBytes },
            },
        maxInlineUtf8Bytes,
      ),
      plugins: cordis,
      stateRoot: dir.stateRoot,
      stop: controller.signal,
      readinessTimeoutMs: BOUND_MS,
      shutdownDeadlineMs: BOUND_MS,
      write: record => records.push(record),
      stderr: line => stderr.push(line),
    })
  let finished = start()
  let stopped = false
  const released = watchReleasedResults(dir.storageRoot)
  try {
    await accepting(records, 0, 'the server')
    const cli = (args: readonly string[], credential?: string) =>
      runOmne({
        args: [...args],
        home,
        server: `http://127.0.0.1:${String(port)}`,
        cwd: dir.base,
        ...(credential === undefined ? {} : { credential }),
      })
    const credential = 'erin-pw-R2D272-5d1a'
    expect((await cli(['register', '--login-identifier', 'erin'], credential)).status).toBe(0)
    expect((await cli(['login', '--login-identifier', 'erin'], credential)).status).toBe(0)
    const created = await cli(['create-session', '--definition', 'coding'])
    expect(created.status, created.stderr).toBe(0)
    const session = String(bodyOf(created)['session'])
    const sent = await cli(['send-input', '--session', session, '--text', 'list your files'])
    expect(sent.status, sent.stderr).toBe(0)
    const clients = savedClients(port, home)
    const readAll = () => allHistory(clients, savedTenant(home), session)
    const history = await pollUntil(
      'the Run to reach a terminal',
      readAll,
      read => read.outcome === 'succeeded' && read.entries.some(e => e.kind === 'run.terminal'),
    )
    expect(history.outcome, JSON.stringify(history)).toBe('succeeded')
    if (!history.entries.some(entry => entry.kind === 'run.terminal')) {
      const diagnostics = await cli(['read-session-diagnostics', '--session', session])
      throw new Error(
        `the Run must reach a terminal before shutdown; model requests=${gateway.requests()}; diagnostics=${JSON.stringify(diagnostics)}`,
      )
    }
    const modelRequests = gateway.requests()
    if (checkRelease !== null) {
      const offloaded = checkRelease === 'offloaded' ? 1 : 0
      const messages = history.entries.filter(entry => entry.kind === 'message.tool').length
      const physical = await pollUntil(
        'every Tool result of the turn to have been seen released',
        () => released.seen(),
        observed => observed.length === messages && resultsReleased(observed, offloaded),
      )
      expect(resultsReleased(physical, offloaded), JSON.stringify(physical)).toBe(true)
      expect(physical).toHaveLength(messages)
      console.info('W3-RELEASE', JSON.stringify(physical))
      const reread = await readAll()
      expect(reread.outcome).toBe('succeeded')
      expect(reread.entries).toEqual(history.entries)
    }
    controller.abort('test: stop')
    stopped = true
    const result = await finished
    const unsettled = records.filter(record => record.kind === 'shutdown-result')
    expect(result.exitCode, JSON.stringify(unsettled)).toBe(0)
    let reopenedEntries: Entry[] | null = null
    if (reopenLimit !== undefined) {
      controller = new AbortController()
      stopped = false
      const before = records.length
      finished = start(reopenLimit)
      await accepting(records, before, 'the reopened server')
      const next = await cli([
        'send-input',
        '--session',
        session,
        '--text',
        'continue from the saved result',
      ])
      expect(next.status, next.stderr).toBe(0)
      const reread = await pollUntil(
        'the second Run to reach a terminal',
        readAll,
        read => read.entries.filter(entry => entry.kind === 'run.terminal').length >= 2,
      )
      expect(reread.outcome, JSON.stringify(reread)).toBe('succeeded')
      reopenedEntries = [...reread.entries]
      expect(reopenedEntries.filter(entry => entry.kind === 'run.terminal')).toHaveLength(2)
      expect(reopenedEntries.slice(0, history.entries.length)).toEqual(history.entries)
      expect(gateway.requests()).toBe(modelRequests)
      controller.abort('test: stop reopened server')
      stopped = true
      expect((await finished).exitCode).toBe(0)
    }
    return {
      entries: history.entries,
      reopenedEntries,
      modelRequests,
      logs: records.filter(
        record => record.kind === 'telemetry' && 'level' in record && record.level === 'warn',
      ),
    }
  } catch (cause) {
    const logs = records.filter(
      record => record.kind === 'telemetry' && 'signal' in record && record.signal === 'log',
    )
    const lifecycle = records.filter(record => record.kind !== 'telemetry')
    throw new Error(
      `release turn failed: ${JSON.stringify({ logs: logs.slice(0, 20), lifecycle: lifecycle.slice(-10), stderr: stderr.slice(-10) })}`,
      { cause },
    )
  } finally {
    released.stop()
    if (!stopped) controller.abort('test: stop')
    await finished.catch(() => undefined)
    await gateway.close()
    dir.remove()
  }
}

const resultText = (entry: Entry | undefined): string =>
  blocksOf(entry)
    .slice(1)
    .map(block => String(block['text'] ?? ''))
    .join('')

const shown = (blocks: readonly unknown[]) =>
  blocks.filter(
    block => (block as { visibility?: { toHuman?: boolean } }).visibility?.toHuman !== false,
  )

describe('a Tool result on the release tree reaches the Agent', () => {
  it(
    'W3-A carries return schemas through native declarations, Tools.inspect and command help into model requests',
    { timeout: 240_000 },
    async () => {
      const seen: string[] = []
      const { entries } = await turnOnRelease(
        toolsThenText(
          [
            {
              id: 'inspect-todo-return',
              name: 'Tools',
              arguments: JSON.stringify({
                command: 'inspect',
                params: { name: 'TodoItems', command: 'add' },
              }),
            },
            {
              id: 'help-todo-return',
              name: 'TodoItems',
              arguments: JSON.stringify({ command: 'help', params: { command: 'add' } }),
            },
          ],
          seen,
        ),
      )
      const first = JSON.parse(seen[0] ?? '') as {
        tools: { function: { name: string; description: string } }[]
      }
      const definition = first.tools.find(tool => tool.function.name === 'TodoItems')
      expect(definition?.function.description).toContain('\nadd {text} - ')
      expect(definition?.function.description).not.toContain('Returns string (string-output@1)')
      for (const tool of first.tools)
        expect(tool.function.description).not.toContain('Program data')
      expect(definition?.function.description).not.toContain('Return value schema')
      const second = JSON.parse(seen[1] ?? '') as {
        messages: { role: string; content: string | { text: string }[] }[]
      }
      const replies = second.messages.filter(message => message.role === 'tool')
      expect(replies).toHaveLength(2)
      for (const reply of replies) {
        const { content } = reply
        const words =
          typeof content === 'string' ? content : content.map(part => part.text).join('')
        expect(words).toContain('Return value schema string-output@1')
        expect(words).toContain('{"type":"string"}')
      }
      expect(entries.at(-1)?.payload['terminal']).toMatchObject({ outcome: 'completed' })
    },
  )

  it.skipIf(process.platform !== 'linux')(
    'W3-A refuses old tool history at the current limit after a real release restart',
    { timeout: 300_000 },
    async () => {
      const result = await turnOnRelease(
        toolsThenText([
          {
            id: 'call_old_inline',
            arguments: JSON.stringify({
              command: 'execute',
              intent: 'test call',
              params: { script: 'awk \'BEGIN { for(i=0;i<24576;i++) printf "x" }\'' },
            }),
          },
        ]),
        undefined,
        'inline',
        8192,
      )
      expect(resultText(result.entries.find(entry => entry.kind === 'message.tool'))).toContain(
        'x'.repeat(24_576),
      )
      expect(result.entries.at(-1)?.payload['terminal']).toMatchObject({ outcome: 'completed' })
      expect(result.reopenedEntries?.at(-1)?.payload['terminal']).toMatchObject({
        outcome: 'failed',
      })
      expect(result.reopenedEntries?.filter(entry => entry.kind === 'message.tool')).toHaveLength(1)
    },
  )

  it(
    'W3-A reads the complete offloaded UTF-8 body through callable Tools pages',
    { timeout: 240_000 },
    async () => {
      const payload = `W3-BODY-BEGIN\n${'中🙂'.repeat(10_240)}\nW3-BODY-END\n`
      const shell =
        'awk \'BEGIN { printf "W3-BODY-BEGIN\\n"; for(i=0;i<10240;i++) printf "中🙂"; printf "\\nW3-BODY-END\\n" }\''
      const model = bodyReadingModel(shell, FINAL)
      const { entries, modelRequests } = await turnOnRelease(model.script, undefined, 'offloaded')
      expect(model.errors).toEqual([])
      expect(model.ended()).toBe(true)
      expect(modelRequests).toBe(model.requests.length)
      expect(modelRequests).toBeLessThanOrEqual(40)
      expect(model.tools[0]).toContain('read_result')
      expect(model.tools[0]).toContain('"reference":"tb1.')
      expect(model.reads.length).toBeGreaterThanOrEqual(2)
      expect(new Set(model.reads.map(read => JSON.stringify(read))).size).toBe(model.reads.length)
      expect(new Set(model.reads.map(read => read.reference)).size).toBe(1)
      const pages = entries
        .filter(entry => entry.kind === 'message.tool')
        .flatMap(entry => blocksOf(entry).filter(block => block['id'] === 'Tools.body'))
      expect(pages.length).toBe(model.reads.length)
      expect(pages.length).toBeGreaterThanOrEqual(2)
      const texts = pages.map(block => {
        expect(block['kind']).toBe('text')
        expect(typeof block['text']).toBe('string')
        const text = String(block['text'])
        expect(text).not.toContain('\uFFFD')
        expect(text.isWellFormed()).toBe(true)
        expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(4096)
        return text
      })
      expect(texts.join('')).toContain(payload)
      expect(texts[0]).toContain('W3-BODY-BEGIN')
      expect(texts.at(-1)).toContain('W3-BODY-END')
      expect(model.tools.at(-1)).toContain('Body traversal ended.')
      expect(entries.at(-1)?.payload['terminal']).toMatchObject({ outcome: 'completed' })
      expect(
        entries
          .filter(entry => entry.kind === 'message.assistant')
          .some(entry => blocksOf(entry).some(block => block['text'] === FINAL)),
      ).toBe(true)
    },
  )

  it(
    'W3-A Linux control executes a small Shell command through the same release assembly',
    { timeout: 240_000 },
    async () => {
      const { entries } = await turnOnRelease(
        toolsThenText([
          {
            id: 'call_small_result',
            arguments: JSON.stringify({
              command: 'execute',
              intent: 'test call',
              params: { script: "printf 'W3-SMALL-OK\\n'" },
            }),
          },
        ]),
        8 * 1024 * 1024,
        'inline',
      )
      expect(resultText(entries.find(entry => entry.kind === 'message.tool'))).toContain(
        'W3-SMALL-OK',
      )
      expect(entries.at(-1)?.payload['terminal']).toMatchObject({ outcome: 'completed' })
    },
  )

  it(
    'W3-A presents a bounded preview for a five MiB Shell result on the release tree',
    { timeout: 240_000 },
    async () => {
      const seen: string[] = []
      const script =
        "printf 'W3-BEGIN\\n'; head -c 5242880 /dev/zero | tr '\\000' 'x'; printf '\\nW3-END\\n'"
      const { entries, modelRequests } = await turnOnRelease(
        toolsThenText(
          [
            {
              id: 'call_large_result',
              arguments: JSON.stringify({
                command: 'execute',
                intent: 'test call',
                params: { script },
              }),
            },
          ],
          seen,
        ),
        8 * 1024 * 1024,
      )
      expect(blocksOf(entries[2])).toMatchObject([
        { kind: 'tool_call', name: 'Shell', callId: 'call_large_result' },
      ])
      const result = entries.find(entry => entry.kind === 'message.tool')
      expect(result, JSON.stringify(entries.map(entry => entry.kind))).toBeDefined()
      const preview = resultText(result)
      expect(preview).toContain('W3-BEGIN')
      expect(preview).toContain('W3-END')
      expect(preview).toContain('read_result')
      expect(Buffer.byteLength(preview, 'utf8')).toBeLessThanOrEqual(65_536)
      expect(seen[1]).not.toContain('x'.repeat(65_537))
      expect(modelRequests).toBe(2)
      expect(entries.at(-1)?.payload['terminal']).toMatchObject({ outcome: 'completed' })
    },
  )

  it(
    'Shell info runs, its result and the final reply enter the history, the Run completes and the stop settles',
    { timeout: 240_000 },
    async () => {
      const { entries, modelRequests } = await turnOnRelease(
        toolsThenText([{ id: 'call_deliver', arguments: '{"command":"info","params":{}}' }]),
      )
      expect(entries.map(entry => entry.kind)).toEqual([
        'message.user',
        'run.started',
        'message.assistant',
        'message.tool',
        'message.assistant',
        'run.terminal',
      ])
      expect(modelRequests).toBe(2)
      expect(blocksOf(entries[2])).toMatchObject([{ kind: 'tool_call', name: 'Shell' }])
      expect(blocksOf(entries[3])[0]).toMatchObject({
        kind: 'tool_result',
        callId: 'call_deliver',
      })
      expect(resultText(entries[3])).toContain('shell=')
      // What the person sees is the final text; a reply on Responses also keeps a hidden reasoning state.
      expect(shown(blocksOf(entries[4]))).toMatchObject([{ kind: 'text', text: FINAL }])
      expect(entries[5]?.payload['terminal']).toMatchObject({ outcome: 'completed' })
    },
  )

  it(
    'a call that names no command reads the tool guide, a wrong parameter reads the command guide, and the other call runs',
    { timeout: 240_000 },
    async () => {
      const seen: string[] = []
      const { entries } = await turnOnRelease(
        toolsThenText(
          [
            { id: 'call_unknown', arguments: '{"command":"nope"}' },
            {
              id: 'call_missing',
              arguments: '{"command":"execute","intent":"test call","params":{}}',
            },
            { id: 'call_info', arguments: '{"command":"info","params":{}}' },
          ],
          seen,
        ),
      )
      expect(entries.map(entry => entry.kind)).toEqual([
        'message.user',
        'run.started',
        'message.assistant',
        'message.tool',
        'message.tool',
        'message.tool',
        'message.assistant',
        'run.terminal',
      ])
      const unknown = resultText(entries[3])
      expect(unknown.startsWith('Shell: there is no command "nope".')).toBe(true)
      expect(unknown).toContain('info {} - ')
      const missing = resultText(entries[4])
      expect(missing).toContain('Shell execute: ')
      expect(missing).toContain(
        'Usage: Shell {"command": "execute", "intent": "<one line: why you make this call>", "params": {script',
      )
      expect(resultText(entries[5])).toContain('shell=')
      expect(entries[7]?.payload['terminal']).toMatchObject({ outcome: 'completed' })
      expect(seen[1]).toContain('there is no command \\"nope\\"')
      expect(seen[1]).toContain('Usage: Shell {\\"command\\": \\"execute\\"')
    },
  )
})
