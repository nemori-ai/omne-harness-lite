import type { Socket } from 'node:net'

const EARLY_BYTES = 65_536

/** Reads on while a client waits, or its leaving would not be noticed. Answers what stops it and gives what came. */
export function keepListening(client: Socket): () => Buffer {
  const early: Buffer[] = []
  let size = 0
  const take = (data: Buffer) => {
    size += data.length
    if (size > EARLY_BYTES) client.destroy()
    else early.push(data)
  }
  const leave = () => client.destroy()
  client.on('data', take)
  client.once('end', leave)
  client.resume()
  return () => {
    client.pause()
    client.off('data', take)
    client.off('end', leave)
    return Buffer.concat(early)
  }
}

/** One becomes the other, each direction ending by itself. */
export function join(client: Socket, up: Socket, first: Buffer): void {
  for (const [one, other] of [
    [client, up],
    [up, client],
  ] as const) {
    one.on('error', () => other.destroy())
    one.on('close', () => other.destroy())
  }
  if (first.length > 0) up.write(first)
  client.pipe(up)
  up.pipe(client)
}
