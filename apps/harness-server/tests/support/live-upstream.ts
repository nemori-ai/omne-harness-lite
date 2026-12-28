import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import {
  upgradeLive,
  type LiveLink,
  type LiveMessage,
} from '../../src/lab/model-gateway/live-socket.ts'
import { certificate } from '../fixtures/model-gateway.ts'
import { appendRefusal, sessionRefusal } from './live-upstream-count.ts'

const PATH = '/v1/live/sessions'
const DECISIONS_PATH = '/v1/decisions'
export const UPSTREAM_ANSWER = 'v=0 answer of the live upstream double'

export type UpstreamDecisionAsk = Readonly<{
  model: string
  input: unknown
  questions: readonly unknown[]
}>

export type UpstreamDecisionReply = Readonly<{
  answers: readonly unknown[]
}>

/** A made session as the double saw it: the body it was made with and what came on its side channel. */
export type MadeSession = Readonly<{ id: string; body: unknown; heard: readonly LiveMessage[] }>

/** The upstream of direct live calls, in this process: it makes a session from an offer and answers
 * it; the side channel the transport attaches is a live session of the gateway's own WebSocket. */
export type LiveUpstreamDouble = Readonly<{
  /** The address of making a session; the side channel is under it. */
  url: string
  /** The certificate the double serves under, for a process of its own to trust. */
  certPath: string
  made(): readonly MadeSession[]
  /** What it was asked to make and answered 400 to, past a limit by its own count. */
  refused(): readonly unknown[]
  decided(): readonly UpstreamDecisionAsk[]
  onDecide(handler: ((ask: UpstreamDecisionAsk) => UpstreamDecisionReply | null) | null): void
  /** Says one event on the side channel of the session, as the upstream would while the call goes. */
  say(id: string, event: LiveMessage): void
  /** Says one sentence of a side as transcript deltas; after each, the decision on every question the session's triggers
   * ask of that side, at the probability given for that delta. */
  speak(id: string, who: 'caller' | 'model', deltas: readonly SpokenDelta[]): Promise<void>
  /** Says on the side channel of the session that it closed, then closes the channel; waits for it to be attached. */
  hangUp(id: string): Promise<void>
  close(): Promise<void>
}>

/** One delta of a transcript, where on the upstream clock it was said, and the probability its decision answers: `by`
 * names a question it answers otherwise. */
export type SpokenDelta = Readonly<{
  text: string
  startMs: number
  endMs: number
  probability: number
  by?: Readonly<Record<string, number>>
}>
const TRANSCRIPT = {
  caller: 'session.input_transcript.delta',
  model: 'session.output_transcript.delta',
} as const

function isUpstreamDecisionAsk(value: Record<string, unknown>): value is UpstreamDecisionAsk {
  return typeof value['model'] === 'string' && Array.isArray(value['questions'])
}

/** The names of the questions the triggers a session was made with ask on the transcript of one type. */
function questionsOf(body: unknown, type: string): readonly string[] {
  const session = (body as { session?: { triggers?: unknown } }).session
  const triggers = Array.isArray(session?.triggers) ? session.triggers : []
  return triggers.flatMap(
    (trigger: { event_type?: unknown; decisions?: { questions?: unknown } }) =>
      trigger.event_type === type && Array.isArray(trigger.decisions?.questions)
        ? trigger.decisions.questions.map((question: { name?: unknown }) => String(question.name))
        : [],
  )
}

/** By default the answer is a fixed text; a real browser needs one made from its offer. */
export async function startLiveUpstream(
  answerOf: (offer: string) => string | Promise<string> = () => UPSTREAM_ANSWER,
): Promise<LiveUpstreamDouble> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harness-live-upstream-')))
  const { keyPath, certPath } = certificate(directory, 'live upstream double')
  const cert = readFileSync(certPath, 'utf8')
  const sessions = new Map<string, { body: unknown; link?: LiveLink }>()
  const refused: unknown[] = []
  const decisionsAsked: UpstreamDecisionAsk[] = []
  let decideHandler: ((ask: UpstreamDecisionAsk) => UpstreamDecisionReply | null) | null = null
  let events = 0
  const say = (link: LiveLink, event: LiveMessage) => {
    events += 1
    link.send({ event_id: `ev_${String(events)}`, ...event })
  }
  const linkOf = (id: string): LiveLink => {
    const link = sessions.get(id)?.link
    if (link === undefined) throw new Error(`no side channel of ${id}`)
    return link
  }
  // The leg is connected once the answer is back; the transport attaches the side channel a moment after.
  const attached = async (id: string) => {
    for (let waited = 0; sessions.get(id)?.link === undefined && waited < 10_000; waited += 50)
      await new Promise(resolve => setTimeout(resolve, 50))
  }
  const server = createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      if (request.method !== 'POST' || (request.url !== PATH && request.url !== DECISIONS_PATH)) {
        response.writeHead(404).end()
        return
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      if (isUpstreamDecisionAsk(parsed)) {
        decisionsAsked.push(parsed)
        const reply = decideHandler?.(parsed) ?? null
        if (reply === null) {
          response.writeHead(503, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ error: { message: 'no decisions handler', code: 503 } }))
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(
          JSON.stringify({
            model: parsed.model,
            provider: 'OpenAI',
            answers: reply.answers,
            usage: { input_tokens: 120, output_tokens: 8, cost: 0.0004 },
          }),
        )
        return
      }
      const refusal = sessionRefusal(parsed['session'])
      if (refusal !== null) {
        refused.push(parsed)
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify(refusal))
        return
      }
      const id = `live_double_${String(sessions.size + 1)}`
      const body = parsed as { transport?: { sdp?: string } }
      sessions.set(id, { body })
      const answered = async () => {
        const sdp = await answerOf(body.transport?.sdp ?? '')
        response.writeHead(201, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ session: { id }, transport: { sdp } }))
      }
      answered().catch(() => response.writeHead(500).end())
    })
  })
  server.on('upgrade', (request, socket) =>
    upgradeLive(request, socket, link => {
      const match = /^\/v1\/live\/sessions\/([^/]+)\/attach$/u.exec(link.path)
      const id = decodeURIComponent(match?.[1] ?? '')
      const session = sessions.get(id)
      if (session === undefined) return 'refuse'
      session.link = link
      link.listen(message => {
        const type = String(message['type'])
        if (type.endsWith('.append')) {
          const { event_id: about, content } = message
          const refusal = appendRefusal(content)
          say(
            link,
            refusal === null
              ? { type: `${type}ed`, client_event_id: about }
              : { type: 'error', error: { ...Object(refusal).error, client_event_id: about } },
          )
        }
        if (type === 'session.close') {
          say(link, { type: 'session.closed', reason: 'close_requested', usage: { seconds: 3 } })
          link.close()
        }
      })
      // The gateway answers the upgrade after the script: the first event goes once that answer is out.
      setImmediate(() => say(link, { type: 'session.started', session: { id } }))
      return 'open'
    }),
  )
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  setDefaultCACertificates([...getCACertificates('default'), cert])
  const { port } = server.address() as AddressInfo
  return {
    url: `https://127.0.0.1:${String(port)}${PATH}`,
    certPath,
    made: () =>
      [...sessions].map(([id, { body, link }]) => ({ id, body, heard: [...(link?.heard ?? [])] })),
    refused: () => [...refused],
    decided: () => [...decisionsAsked],
    onDecide(handler) {
      decideHandler = handler
    },
    say(id, event) {
      say(linkOf(id), event)
    },
    async speak(id, who, deltas) {
      await attached(id)
      const link = linkOf(id)
      const asked = questionsOf(sessions.get(id)?.body, TRANSCRIPT[who])
      for (const { text, startMs, endMs, probability, by } of deltas) {
        events += 1
        const source = `ev_${String(events)}`
        link.send({
          event_id: source,
          type: TRANSCRIPT[who],
          start_ms: startMs,
          end_ms: endMs,
          delta: text,
        })
        if (asked.length === 0) continue
        const answers = asked.map(name => ({
          type: 'predicate',
          name,
          probability: by?.[name] ?? probability,
        }))
        say(link, {
          type: 'decision.event',
          delegation_id: null,
          event: { type: 'decision.completed', decision: { model: 'double', answers } },
          source_event_id: source,
          source_event_type: TRANSCRIPT[who],
          trigger_id: 'trg_double',
        })
      }
    },
    async hangUp(id) {
      await attached(id)
      const link = linkOf(id)
      say(link, { type: 'session.closed', reason: 'remote_hangup', usage: { seconds: 3 } })
      link.close()
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      setDefaultCACertificates(getCACertificates('default').filter(each => each !== cert))
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
