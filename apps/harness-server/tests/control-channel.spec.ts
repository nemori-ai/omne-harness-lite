import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { askChannel, listenChannel } from '../src/control-channel.ts'
import { withStop } from '../src/control-port.ts'

describe('control channel', () => {
  let root: string | undefined
  const channel = async () => {
    root ??= realpathSync(mkdtempSync(join(tmpdir(), 'bw-channel-')))
    return join(root, 'channel.sock')
  }

  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  it('answers one request with every line the handler writes', async () => {
    const path = await channel()
    const seen: unknown[] = []
    const server = await listenChannel(path, async (request, tell) => {
      seen.push(request)
      tell({ kind: 'impact', rows: 1 })
      tell({ kind: 'result', outcome: 'swapped' })
    })
    await expect(askChannel(path, { op: 'swap', line: 'a' })).resolves.toEqual([
      { kind: 'impact', rows: 1 },
      { kind: 'result', outcome: 'swapped' },
    ])
    expect(seen).toEqual([{ op: 'swap', line: 'a' }])
    await server.close()
  })

  it('gives the handler undefined for a request it cannot read', async () => {
    const path = await channel()
    const server = await listenChannel(path, async (request, tell) => {
      tell({ kind: 'result', outcome: request === undefined ? 'unread' : 'read' })
    })
    const text = await new Promise<string>((resolve, reject) => {
      const socket = createConnection(path)
      let received = ''
      socket.setEncoding('utf8')
      socket.on('error', reject)
      socket.once('connect', () => socket.write('not json\n'))
      socket.on('data', (chunk: string) => (received += chunk))
      socket.once('end', () => resolve(received))
    })
    expect(text).toContain('unread')
    await server.close()
  })

  it('refuses in a line when the handler throws', async () => {
    const path = await channel()
    const server = await listenChannel(path, async () => {
      throw new Error('boom')
    })
    await expect(askChannel(path, { op: 'swap' })).resolves.toEqual([
      { kind: 'result', outcome: 'refused', reason: 'internal' },
    ])
    await server.close()
  })

  it.skipIf(process.platform === 'win32')('takes the socket file away when it closes', async () => {
    const path = await channel()
    const server = await listenChannel(path, async (_request, tell) => {
      tell({ kind: 'result', outcome: 'ok' })
    })
    expect(existsSync(path)).toBe(true)
    await server.close()
    expect(existsSync(path)).toBe(false)
  })
})

describe('withStop', () => {
  it('answers {op: stop} itself and gives the rest to the owner', async () => {
    const stopped: string[] = []
    const handler = withStop(
      async (_request, tell) => {
        tell({ kind: 'result', outcome: 'other' })
      },
      reason => stopped.push(reason),
    )
    const stopping: unknown[] = []
    await handler({ op: 'stop' }, line => stopping.push(line))
    expect(stopping).toEqual([{ kind: 'result', outcome: 'stopping' }])
    expect(stopped).toEqual(['control stop'])
    const other: unknown[] = []
    await handler({ op: 'swap' }, line => other.push(line))
    expect(other).toEqual([{ kind: 'result', outcome: 'other' }])
  })
})
