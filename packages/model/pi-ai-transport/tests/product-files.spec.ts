import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ExchangeResources, InFlightExchange } from '../src/http.ts'
import { openProductFiles, type ProductFiles } from '../src/product-files.ts'
import { readAll } from './support/read-all.ts'

const resourcesOf = (closed = false) => {
  const inFlight = new Set<InFlightExchange>()
  return { resources: { closed, inFlight } as unknown as ExchangeResources, inFlight }
}

async function opened(resources: ExchangeResources): Promise<ProductFiles> {
  const files = await openProductFiles(resources)
  if (files === null) throw new Error('no product files')
  return files
}

describe('the files a job product waits in', () => {
  it('keeps each product in its own file of a new directory, held while its facts are unread', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    await writeFile(files.path(0), Uint8Array.from([1, 2, 3]))
    expect(files.path(1)).not.toBe(files.path(0))
    expect(dirname(files.path(1))).toBe(dirname(files.path(0)))
    expect(inFlight.size).toBe(1)
    expect(Array.from(await readAll(files.read(0)))).toEqual([1, 2, 3])
  })

  it('removes the directory once its facts are read to the end', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    await writeFile(files.path(0), Uint8Array.from([7]))
    const seen: string[] = []
    for await (const fact of files.facts(['product', 'ended'])) seen.push(fact)
    expect(seen).toEqual(['product', 'ended'])
    expect(existsSync(dirname(files.path(0)))).toBe(false)
    expect(inFlight.size).toBe(0)
  })

  it('removes the directory when its facts are closed early', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    await writeFile(files.path(0), Uint8Array.from([7]))
    for await (const fact of files.facts(['product', 'ended'])) if (fact === 'product') break
    expect(existsSync(dirname(files.path(0)))).toBe(false)
    expect(inFlight.size).toBe(0)
  })

  it('removes facts never read when the network stops what it has in flight', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    await writeFile(files.path(0), Uint8Array.from([7]))
    files.facts(['product'])
    const [held] = [...inFlight]
    held?.stop()
    await held?.stopped
    expect(existsSync(dirname(files.path(0)))).toBe(false)
    expect(inFlight.size).toBe(0)
  })

  it('removes the directory only after a writer still opening has closed, and nothing fails later', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    const sink = files.write(0)
    const errors: Error[] = []
    sink.on('error', error => errors.push(error))
    sink.write(Uint8Array.from([1, 2, 3]))
    await files.discard()
    expect(sink.closed).toBe(true)
    expect(existsSync(dirname(files.path(0)))).toBe(false)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(errors).toEqual([])
    expect(inFlight.size).toBe(0)
  })

  it('discards once however often asked, and opens nothing on a closed network', async () => {
    const { resources, inFlight } = resourcesOf()
    const files = await opened(resources)
    await Promise.all([files.discard(), files.discard()])
    await files.discard()
    expect(existsSync(dirname(files.path(0)))).toBe(false)
    expect(inFlight.size).toBe(0)
    expect(await openProductFiles(resourcesOf(true).resources)).toBeNull()
  })
})
