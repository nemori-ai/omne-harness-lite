import { createHash } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import type { Turn, Turns } from '../content-swap/held-directory.ts'
import { tokenOf } from '../host-paths.ts'

const now = () =>
  /* wall-clock: operation-timing -- End the wait for a name at its bound. */ performance.now()

/** Linux abstract sockets: one holder on the machine, let go by the system however the process ends, no file left. */
const socketOf = (key: string) =>
  `\0omne-file-${createHash('sha256').update(key).digest('hex').slice(0, 40)}`

function tryHold(path: string): Promise<Turns | 'taken'> {
  return new Promise((resolve, reject) => {
    const waiting = new Set<Socket>()
    const server: Server = createServer(socket => {
      waiting.add(socket)
      socket.on('error', () => undefined).on('close', () => waiting.delete(socket))
    })
    server.on('error', error => {
      if (Reflect.get(error, 'code') === 'EADDRINUSE') resolve('taken')
      else reject(error)
    })
    // `exclusive`: a worker of a node cluster would otherwise share one listener with its siblings.
    server.listen({ path, exclusive: true }, () =>
      resolve({
        release() {
          server.close()
          for (const socket of waiting) socket.destroy()
        },
      }),
    )
  })
}

/** Until the holder lets go or is gone: its end of the connection closes either way. */
function letGo(path: string, mostMs: number): Promise<void> {
  return new Promise(resolve => {
    const socket = connect({ path })
    const timer = setTimeout(() => socket.destroy(), mostMs)
    socket.on('error', () => undefined)
    socket.on('close', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function hold(key: string, until: number): Promise<Turns | undefined> {
  const path = socketOf(key)
  for (;;) {
    const held = await tryHold(path)
    if (held !== 'taken') return held
    const left = until - now()
    if (left <= 0) return undefined
    await letGo(path, left)
    // A stranger on the name may turn every connection away at once.
    await delay(1)
  }
}

/** Holds every turn, or none when they are not all free in time. Taken in one order, so two callers never wait for each other. */
export async function takeTurns(
  turns: readonly Turn[],
  waitMs: number,
): Promise<Turns | undefined> {
  const until = now() + waitMs
  const keys = new Set<string>()
  for (const { parent, tag } of turns) keys.add(`${tokenOf(await parent.stat()).token}/${tag}`)
  const held: Turns[] = []
  const release = () => {
    for (const each of held.splice(0)) each.release()
  }
  try {
    for (const key of [...keys].sort()) {
      const one = await hold(key, until)
      if (one === undefined) {
        release()
        return undefined
      }
      held.push(one)
    }
  } catch (error) {
    release()
    throw error
  }
  return { release }
}
