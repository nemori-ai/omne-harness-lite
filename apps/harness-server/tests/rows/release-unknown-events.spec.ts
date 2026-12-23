// @module-tag slow
import { createServer, type Server } from 'node:http'
import { afterEach, expect, it } from 'vitest'
import { renderReply } from '../fixtures/gateway-wire.ts'
import { setModelSwitches } from '../support/model-switches.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  storedDispatchDiagnostics,
} from '../support/release-tree.ts'

const sse = (events: readonly unknown[]) =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

const servers: Server[] = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

type Case = Readonly<{
  model: string
  provider: string
  path: '/api/v1/responses' | '/api/v1/messages'
  reply: string
  inject: (body: string) => string
  skipped: readonly string[]
}>

const after = (body: string, marker: string, frame: string): string => {
  const at = body.indexOf('\n\n', body.indexOf(marker))
  if (at < 0) throw new Error(`no ${marker} in the rendered stream`)
  return `${body.slice(0, at + 2)}${frame}${body.slice(at + 2)}`
}

const CASES: readonly Case[] = [
  {
    model: 'openai/gpt-6.2-sol',
    provider: 'OpenAI',
    path: '/api/v1/responses',
    reply: 'done on gpt',
    inject: body =>
      `data: ${JSON.stringify({ type: 'response.queued', sequence_number: 0 })}\n\n` +
      after(
        body,
        '"response.output_text.delta"',
        `data: ${JSON.stringify({ type: 'response.output_text.annotation.added', output_index: 0, content_index: 0, annotation_index: 0, annotation: { type: 'url_citation' } })}\n\n`,
      ),
    skipped: ['response.queued', 'response.output_text.annotation.added'],
  },
  {
    model: 'anthropic/claude-sonnet-5.6',
    provider: 'Anthropic',
    path: '/api/v1/messages',
    reply: 'done on Claude',
    inject: body =>
      after(
        body,
        '"content_block_delta"',
        `event: message_paused\ndata: ${JSON.stringify({ type: 'message_paused' })}\n\n`,
      ),
    skipped: ['message_paused'],
  },
]

/** Answers every model request with the gateway's own stream for `path`, with frames of unknown types put in. */
async function injecting(item: Case): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const model = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string }).model
      const serving = { model, provider: item.provider }
      const rendered = renderReply(item.path, {
        status: 200,
        contentType: 'text/event-stream',
        body: sse([
          { ...serving, choices: [{ delta: { content: item.reply } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
        ]),
      })
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(item.inject(rendered.body))
    })
  })
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${address.port}`
}

it.each(CASES)(
  'a round on $model goes on past event types its engine does not read, and names them in the diagnostics',
  { timeout: 300_000 },
  async item => {
    const origin = await injecting(item)
    let roots = ''
    await onReleaseTree(
      {
        permission: 'bypass-permissions',
        collaboration: 'co-work',
        model: item.model,
        script: () => ({ status: 500, contentType: 'application/json', body: '{}' }),
        route: asked =>
          (JSON.parse(asked.body) as { model?: string }).model === item.model
            ? `${origin}${asked.path}`
            : null,
      },
      async tree => {
        roots = tree.storageRoot
        await setModelSwitches(tree, { [item.model]: true })
        const session = await tree.startSession('Say you are done.')
        const history = await pollUntil(
          'the run ends',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(JSON.stringify(history)).toContain(item.reply)
        expect(JSON.stringify(history)).not.toContain('unsupported-event')
        expect(storedDispatchDiagnostics(roots)).toEqual(
          expect.arrayContaining(item.skipped.map(type => ({ kind: 'event-skipped', type }))),
        )
      },
    )
  },
)
