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

const PATH = '/v1/live/sessions'
export const UPSTREAM_ANSWER = 'v=0 answer of the live upstream double'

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
  /** Says one event on the side channel of the session, as the upstream would while the call goes. */
  say(id: string, event: LiveMessage): void
  /** Says on the side channel of the session that it closed, then closes the channel; waits for it to be attached. */
  hangUp(id: string): Promise<void>
  close(): Promise<void>
}>

/** By default the answer is a fixed text; a real browser needs one made from its offer. */
export async function startLiveUpstream(
  answerOf: (offer: string) => string = () => UPSTREAM_ANSWER,
): Promise<LiveUpstreamDouble> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harness-live-upstream-')))
  const { keyPath, certPath } = certificate(directory, 'live upstream double')
  const cert = readFileSync(certPath, 'utf8')
  const sessions = new Map<string, { body: unknown; link?: LiveLink }>()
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
  const server = createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== PATH) {
        response.writeHead(404).end()
        return
      }
      const id = `live_double_${String(sessions.size + 1)}`
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        transport?: { sdp?: string }
      }
      sessions.set(id, { body })
      response.writeHead(201, { 'content-type': 'application/json' })
      const sdp = answerOf(body.transport?.sdp ?? '')
      response.end(JSON.stringify({ session: { id }, transport: { sdp } }))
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
        if (type.endsWith('.append'))
          say(link, { type: `${type}ed`, client_event_id: message['event_id'] })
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
    say(id, event) {
      say(linkOf(id), event)
    },
    async hangUp(id) {
      // The leg is connected once the answer is back; the transport attaches the side channel a moment after.
      for (let waited = 0; sessions.get(id)?.link === undefined && waited < 10_000; waited += 50)
        await new Promise(resolve => setTimeout(resolve, 50))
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
