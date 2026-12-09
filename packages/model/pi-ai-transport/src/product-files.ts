// A product taken from a job waits in a file until the store reads it, so memory does not grow with its size.
// The files go when the facts naming them end or are closed, and when the network closes at the latest.
import { createReadStream, createWriteStream, type WriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExchangeResources } from './http.ts'

export type ProductFiles = Readonly<{
  path(index: number): string
  /** A writer of the file at `index`; the files are removed only after every writer has closed. */
  write(index: number): WriteStream
  read(index: number): AsyncIterable<Uint8Array>
  facts<T>(facts: readonly T[]): AsyncGenerator<T, void, undefined>
  discard(): Promise<void>
}>

export async function openProductFiles(resources: ExchangeResources): Promise<ProductFiles | null> {
  if (resources.closed) return null
  const directory = await mkdtemp(join(tmpdir(), 'omne-products-')).catch(() => null)
  if (directory === null) return null
  const root = directory
  const writers = new Set<WriteStream>()
  let gone: Promise<void> | undefined
  const held = {
    stop: () => void discard(),
    get stopped() {
      return gone ?? Promise.resolve()
    },
  }
  function discard(): Promise<void> {
    gone ??= Promise.all([...writers].map(closed))
      .then(() => rm(root, { recursive: true, force: true }))
      .catch(() => undefined)
      .then(() => {
        resources.inFlight.delete(held)
      })
    return gone
  }
  resources.inFlight.add(held)
  const path = (index: number) => join(root, `product-${index}`)
  return {
    path,
    write(index) {
      const sink = createWriteStream(path(index))
      writers.add(sink)
      sink.once('close', () => writers.delete(sink))
      return sink
    },
    async *read(index) {
      yield* createReadStream(path(index))
    },
    async *facts(facts) {
      try {
        yield* facts
      } finally {
        await discard()
      }
    },
    discard,
  }
}

// A removal must not run under an open still on its way: that open would fail with no one listening.
function closed(sink: WriteStream): Promise<void> {
  if (sink.closed) return Promise.resolve()
  return new Promise(done => {
    sink.once('close', () => done())
    sink.destroy()
  })
}

export async function* inHand(bytes: Uint8Array): AsyncGenerator<Uint8Array, void, undefined> {
  yield bytes
}
