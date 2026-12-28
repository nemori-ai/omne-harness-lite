// What a walk through a call stands on: a real server whose live calls go to an upstream double, and a tenant that may call.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import type { Asked } from '../../harness-server/src/lab/model-gateway/asked.ts'
import {
  startModelGateway,
  type GatewayAnswer,
} from '../../harness-server/tests/fixtures/model-gateway.ts'
import { DEFAULT_READINESS_TIMEOUT_MS } from '../../harness-server/src/local/operator-defaults.ts'
import {
  freePort,
  newScratch,
  operatorLayer,
  startServer,
  writeOperator,
  type ServerHandle,
} from '../../harness-server/tests/r9/support.ts'
import {
  startLiveUpstream,
  type LiveUpstreamDouble,
} from '../../harness-server/tests/support/live-upstream.ts'
import { protocolClients, tenantOf } from '../../harness-server/tests/support/protocol-clients.ts'
import { expect } from './desktop.ts'

/** One streamed answer of the gateway: these events, then the end. */
export const streamed = (events: readonly unknown[]) => ({
  status: 200,
  contentType: 'text/event-stream',
  body: [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), 'data: [DONE]\n\n'].join(''),
})

/** One second of a 440 Hz tone, 16-bit mono at 48 kHz: what the fake microphone hears. */
export function toneWav(): Buffer {
  const rate = 48_000
  const samples = Buffer.alloc(rate * 2)
  for (let i = 0; i < rate; i++)
    samples.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + samples.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(samples.length, 40)
  return Buffer.concat([head, samples])
}

export type Stack = Readonly<{
  origin: string
  server: ServerHandle
  upstream: LiveUpstreamDouble
  stop(): Promise<void>
}>

/** A real server whose openai live calls go to the upstream double, the gateway for everything else. */
export async function startLiveStack(
  scripted: (asked: Asked) => GatewayAnswer | Promise<GatewayAnswer>,
  answerOf: (offer: string) => string | Promise<string>,
  /** The plugins the deployment carries, instead of those of the release. */
  stockDirectory?: string,
  /** How many model calls of a tenant go on at once; the server of the tests has them one after the other. */
  callsAtOnce?: number,
): Promise<Stack> {
  const scratch = newScratch('desktop-live-')
  const gateway = await startModelGateway(async request => scripted(request.asked))
  const upstream = await startLiveUpstream(answerOf)
  const bundle = join(scratch.base, 'trusted.pem')
  writeFileSync(
    bundle,
    `${readFileSync(gateway.certPath, 'utf8')}\n${readFileSync(upstream.certPath, 'utf8')}`,
  )
  const port = await freePort()
  const operatorPath = join(scratch.base, 'operator.json')
  const layer = operatorLayer({
    storageRoot: scratch.storageRoot,
    port,
    modelRoute: gateway.url,
    // The call is a model call of its own next to the round of its session.
    unacknowledgedResults: callsAtOnce ?? 8,
  }) as {
    ops: { kind: string; id: string; config?: Record<string, unknown> }[]
  }
  if (stockDirectory !== undefined)
    layer.ops.push({ kind: 'replace', id: 'plugin-host', config: { stockDirectory } })
  for (const op of layer.ops)
    if (op.id === 'model-records') {
      const sendStage = op.config?.['sendStage'] as { endpoints: Record<string, string> }
      sendStage.endpoints = { ...sendStage.endpoints, openai: upstream.url }
    }
  writeOperator(operatorPath, layer)
  const server = await startServer({
    stateRoot: scratch.stateRoot,
    operatorPath,
    port,
    extraCaPath: bundle,
    readinessTimeoutMs: DEFAULT_READINESS_TIMEOUT_MS,
  })
  return {
    origin: `http://127.0.0.1:${String(server.port)}`,
    server,
    upstream,
    async stop() {
      await server.stop().catch(() => undefined)
      await upstream.close().catch(() => undefined)
      await gateway.close().catch(() => undefined)
      scratch.remove()
    },
  }
}

/** The protocol clients of the person signed in on the app, from its login cookie. */
export async function clientsOf(app: ElectronApplication, origin: string) {
  const cookie = await app.evaluate(async ({ session }) => {
    const [found] = await session.fromPartition('persist:omne').cookies.get({ name: 'omne_login' })
    return found?.value ?? ''
  })
  const login = JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')) as {
    proof: string
    tenant: string
  }
  return {
    clients: protocolClients(origin, () => ({ proof: login.proof, tenant: login.tenant })),
    tenant: tenantOf(login.tenant),
  }
}

type Clients = Awaited<ReturnType<typeof clientsOf>>

/** Lets the tenant use the live model: a new tenant's switches are off. */
export async function turnOnLive(
  clients: Clients['clients'],
  tenant: Clients['tenant'],
): Promise<void> {
  const owner = { kind: 'asset', category: 'model-provider', name: 'openai' } as const
  // Reading the settings installs the release's provider for the tenant; until it settles a setting answers that
  // its basis is not there yet, so the write starts over while it says so (as audio-turn.spec.ts does).
  await clients.assets['list-settings']({
    tenant,
    scope: { kind: 'asset', asset: { category: 'model-provider', name: 'openai' } },
    after: null,
    limit: 100,
  })
  const switches = {
    kind: 'object',
    entries: [
      {
        key: 'live',
        value: {
          kind: 'object',
          entries: [{ key: 'gpt-live-1.1', value: { kind: 'boolean', value: true } }],
        },
      },
    ],
  } as const
  const written = async () => {
    const described = await clients.assets['describe-setting']({
      tenant,
      owner,
      item: 'model-switches',
    })
    if (described.outcome !== 'succeeded') return described.outcome
    const answered = await clients.assets['set-setting']({
      tenant,
      owner,
      item: 'model-switches',
      operation: 'turn-on-live',
      expectedRevision: described.body.item.revision,
      value: { kind: 'ordinary', value: switches },
    })
    return answered.outcome
  }
  let last = await written()
  await expect
    .poll(async () => (last === 'basis-unavailable' ? (last = await written()) : last), {
      timeout: 60_000,
      intervals: [500],
    })
    .not.toBe('basis-unavailable')
  expect(last).toBe('succeeded')
}
