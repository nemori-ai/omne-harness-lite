// What the tools of a plugin keep their products with on the release (TL-83): the store of now, held as the call itself.
import type { TenantId } from '@omne-harness/legal-identity'
import { toolProductHolder } from '@omne-harness/tool-host-local'
import { expect, it } from 'vitest'
import {
  guestProducts,
  TOOLS_EXAMPLE,
  TOOLS_GIVES,
} from '../../../src/rows/tool-entry-sources/index.ts'

const REF = {
  storage: 'media',
  key: 'k-1',
  mediaType: 'image/png',
  bytes: '68',
  digest: 'sha256:aa',
}
const ACCESS = {
  principal: 'alice-principal',
  tenant: 'alice' as unknown as TenantId,
  call: 'call-7',
}

it('holds a reference as the call that gives it back: the holder is the product holder of that call, never one the plugin names', async () => {
  const asked: unknown[] = []
  const products = guestProducts(() => ({
    async hold(input: unknown) {
      asked.push(input)
      return { ok: { ref: REF, facts: { kind: 'file' } } }
    },
  }))
  expect(await products()?.hold(ACCESS, REF)).toEqual({ ok: { ref: REF, facts: { kind: 'file' } } })
  expect(asked).toEqual([
    {
      principal: 'alice-principal',
      tenant: 'alice',
      holder: toolProductHolder('call-7'),
      ref: REF,
    },
  ])
})

it('is not there while no provider stores products, read anew at each call', () => {
  let store: object | undefined
  const products = guestProducts(() => store as never)
  expect(products()).toBeUndefined()
  store = { hold: async () => ({ failure: { kind: 'invalid', reason: 'no' } }) }
  expect(products()).toBeDefined()
})

it('tells an agent that a tool may give back blocks, what a block is, and that an image is written in modalities', () => {
  expect(TOOLS_GIVES).toContain('{ content: [blocks] }')
  expect(TOOLS_GIVES).toContain('modalities')
  expect(TOOLS_GIVES).toContain('never its bytes')
})

// An agent copies the example from one look at the point, 4096 bytes that also tell what is placed there now.
it('fits, with its example, into the look an agent copies it from', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).length
  expect(bytes(TOOLS_GIVES) + bytes(TOOLS_EXAMPLE)).toBeLessThan(2340)
})
