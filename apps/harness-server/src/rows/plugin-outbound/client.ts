import type { Outgoing, Received } from './request.ts'

export type ClientLimits = Readonly<{ timeoutMs: number; maxBodyBytes: number }>

/** How one request ended. `timeout` is not known to have failed: it may have reached the other end, and it is not sent again. */
export type Sent =
  | Readonly<{ kind: 'received'; received: Received }>
  | Readonly<{ kind: 'too-large' }>
  | Readonly<{ kind: 'timeout' }>
  | Readonly<{ kind: 'network'; diagnostic: string }>

export type Send = (outgoing: Outgoing) => Promise<Sent>

class TooLarge extends Error {}

async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array> {
  if (body === null) return new Uint8Array(0)
  const reader = body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) throw new TooLarge()
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(parts, size)
}

// Only the error's code is told: a message may quote what was sent, and the secret was sent.
function diagnosticOf(error: unknown): string {
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined
  const code = cause?.code
  return typeof code === 'string' && /^[A-Z0-9_]+$/u.test(code) ? code : 'the connection failed'
}

/** Sends one request once, redirects not followed, under a total time limit and a limit on the body it reads back. */
export function createSend(limits: ClientLimits): Send {
  return async outgoing => {
    const total = AbortSignal.timeout(limits.timeoutMs)
    try {
      const response = await fetch(outgoing.url, {
        method: outgoing.method,
        headers: outgoing.headers,
        redirect: 'manual',
        signal: total,
        ...(outgoing.body !== undefined && { body: outgoing.body }),
      })
      const bytes = await readCapped(response.body, limits.maxBodyBytes)
      const headers = [...response.headers.entries()]
      return { kind: 'received', received: { status: response.status, headers, bytes } }
    } catch (error) {
      if (error instanceof TooLarge) return { kind: 'too-large' }
      if (total.aborted) return { kind: 'timeout' }
      return { kind: 'network', diagnostic: diagnosticOf(error) }
    }
  }
}
