import type { ConverterEngine } from '@omne-harness/media-contract'
import { createPdfTextEngine } from '@omne-harness/media-engine-pdf'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { pageReaders } from '../../../src/rows/tool-bindings/page-readers.ts'

const sample = (name: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../../packages/media/media-engine-pdf/tests/fixtures/${name}`,
        import.meta.url,
      ),
    ),
  )
const caller = { tenant: 'tenant' as never, principal: null }

function reading(engine: ConverterEngine | null) {
  const asked: unknown[] = []
  let out = 0
  const engines = {
    borrow(name: string, tenant: unknown) {
      asked.push([name, tenant])
      if (engine === null) return null
      out += 1
      return { engine, withdrawn: new AbortController().signal, release: () => void (out -= 1) }
    },
  }
  const reader = pageReaders({ get: () => engines } as never, caller)['application/pdf']!
  return {
    asked,
    held: () => out,
    read: (body: Uint8Array) => reader.read(body, new AbortController().signal),
  }
}

it('a PDF gives its text layer, taken out by the engine of the tenant, and the engine is given back', async () => {
  const { read, asked, held } = reading(createPdfTextEngine())
  expect(await read(sample('passphrase.pdf'))).toHaveProperty('text')
  expect(asked).toEqual([['pdf.extract-text', caller.tenant]])
  expect(held()).toBe(0)
})

it.each([
  ['no-text.pdf', /pictures/u],
  ['damaged', /damaged/u],
])('one without words says why: %s', async (name, why) => {
  const { read, held } = reading(createPdfTextEngine())
  const body = name === 'damaged' ? new TextEncoder().encode('not a PDF') : sample(name)
  expect(await read(body)).toEqual({ problem: expect.stringMatching(why) })
  expect(held()).toBe(0)
})

it('without the engine a PDF is not read, and an engine that throws is given back', async () => {
  expect(await reading(null).read(new Uint8Array())).toEqual({
    problem: 'nothing here takes the text out of one',
  })
  const broken = reading({
    ...createPdfTextEngine(),
    convert: () => Promise.reject(new Error('gone')),
  })
  await expect(broken.read(new Uint8Array())).rejects.toThrow('gone')
  expect(broken.held()).toBe(0)
})
