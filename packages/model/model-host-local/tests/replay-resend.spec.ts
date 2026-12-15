// @module-tag slow — starts openssl child processes and real local HTTPS servers, writes vault
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createCertificate, startHttpsServer } from './support/https-server.ts'
import { assembleLocalHost, decoded, isGatewayPath } from './support/local-host.ts'
import {
  continuedRequest,
  firstRoundRequest,
  RECORD_CASES,
  RECORDING_FILES,
  replayRound,
} from './support/recording-cases.ts'
import { recordingDirectory, replayLabel } from './support/replay.ts'

// The shape of the refusal the Messages engine classifies: a carried signature that does not hold.
const SIGNATURE_REFUSAL = JSON.stringify({
  type: 'error',
  error: {
    type: 'invalid_request_error',
    message: 'messages.1.content.0: Invalid `signature` in `thinking` block',
  },
})

it('a refusal names the reasoning state it does not accept; the resend leaves out that one, and the call completes (C3, C4)', async () => {
  const first = firstRoundRequest(RECORD_CASES['anthropic-reasoning'])
  const vault = realpathSync(mkdtempSync(join(tmpdir(), 'model-host-local-resend-')))
  const certificate = createCertificate()
  try {
    const replayed = await replayRound({
      request: first,
      recording: recordingDirectory('anthropic-reasoning'),
      label: replayLabel('resend-first', 'anthropic-reasoning'),
      vault,
    })
    const request = continuedRequest({ first, replayed })
    const stream = readFileSync(
      join(recordingDirectory('anthropic-reasoning-continued'), RECORDING_FILES.stream),
    )
    let answered = 0
    const server = await startHttpsServer(certificate, (res, received) => {
      if (!isGatewayPath(received.path)) {
        res.writeHead(404).end()
        return
      }
      answered += 1
      if (answered === 1) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(SIGNATURE_REFUSAL)
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(stream)
    })
    const local = assembleLocalHost({
      request,
      label: replayLabel('resend', 'anthropic-reasoning-continued'),
      directory: vault,
      gateway: { url: server.url, ca: certificate.cert },
      retry: { maxAttempts: 2, maxElapsedMs: 1000, delaysMs: [0], jitter: 0 },
    })
    try {
      const { driven } = await local.drive()
      expect(driven).toEqual({ ok: undefined })
      const bodies = server.requests.filter(item => isGatewayPath(item.path)).map(item => item.body)
      expect(bodies).toHaveLength(2)
      // The first dispatch carried the signed thinking of the first round; the resend carries none.
      expect(bodies[0]).toContain('"signature"')
      expect(bodies[1]).not.toContain('"signature"')
      const records = decoded(
        await local.commands.dispatches({ ...local.access, call: local.call }),
      )
      const refused =
        request.kind === 'llm' ? request.messages.find(m => m.role === 'assistant')?.id : undefined
      expect(refused).toBeDefined()
      expect(
        records.map(record => [record.notAccepted, record.replayResend, record.unaccepted]),
      ).toEqual([
        [[refused], undefined, undefined],
        [undefined, true, [refused]],
      ])
      expect(records[0]?.terminal).toMatchObject({
        kind: 'failed',
        fault: { cause: 'replay-rejected', upstreamStatus: '400' },
      })
      expect(records[1]?.terminal).toMatchObject({ kind: 'completed' })
      expect(records[1]?.supplier).toEqual(records[0]?.supplier)
    } finally {
      await local.close()
      await server.close()
    }
  } finally {
    certificate.dispose()
    rmSync(vault, { recursive: true, force: true })
  }
})

// The upstream took the request but dropped the carried thinking block, and reports it in the usage event.
const DROPPED =
  '"input_transformations":[{"type":"thinking_dropped","path":"messages.1.content.0","reason":"prefix_binding_mismatch"}],'

it('a reasoning state the upstream reports it dropped is one the call records as not accepted (C5)', async () => {
  const first = firstRoundRequest(RECORD_CASES['anthropic-reasoning'])
  const vault = realpathSync(mkdtempSync(join(tmpdir(), 'model-host-local-dropped-')))
  const certificate = createCertificate()
  try {
    const replayed = await replayRound({
      request: first,
      recording: recordingDirectory('anthropic-reasoning'),
      label: replayLabel('dropped-first', 'anthropic-reasoning'),
      vault,
    })
    const request = continuedRequest({ first, replayed })
    const recorded = readFileSync(
      join(recordingDirectory('anthropic-reasoning-continued'), RECORDING_FILES.stream),
      'utf8',
    )
    const stream = recorded.replace('"type":"message_delta",', `"type":"message_delta",${DROPPED}`)
    expect(stream).not.toBe(recorded)
    const server = await startHttpsServer(certificate, (res, received) => {
      if (!isGatewayPath(received.path)) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(stream)
    })
    const local = assembleLocalHost({
      request,
      label: replayLabel('dropped', 'anthropic-reasoning-continued'),
      directory: vault,
      gateway: { url: server.url, ca: certificate.cert },
      retry: { maxAttempts: 2, maxElapsedMs: 1000, delaysMs: [0], jitter: 0 },
    })
    try {
      const { driven } = await local.drive()
      expect(driven).toEqual({ ok: undefined })
      const records = decoded(
        await local.commands.dispatches({ ...local.access, call: local.call }),
      )
      const dropped =
        request.kind === 'llm' ? request.messages.find(m => m.role === 'assistant')?.id : undefined
      expect(dropped).toBeDefined()
      expect(records).toHaveLength(1)
      expect(records[0]?.notAccepted).toEqual([dropped])
      expect(records[0]?.terminal).toMatchObject({ kind: 'completed' })
    } finally {
      await local.close()
      await server.close()
    }
  } finally {
    certificate.dispose()
    rmSync(vault, { recursive: true, force: true })
  }
})
