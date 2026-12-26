import { expectTypeOf, test } from 'vitest'
import type { BroughtDefinition } from '../src/cordis.ts'

test('who brings an official definition names its asset and version, and has no word for the lock', () => {
  expectTypeOf<keyof BroughtDefinition['item']>().toEqualTypeOf<'asset' | 'version'>()
  const body = { kind: 'object', entries: [] } as const
  const brought: BroughtDefinition = {
    name: 'a',
    item: { asset: 'official/x/a', version: 'v' },
    body,
  }
  // @ts-expect-error the lock of the official layer is the evaluation's, not the bringer's
  const locked: BroughtDefinition = { ...brought, item: { ...brought.item, immutable: true } }
  expectTypeOf(locked).toEqualTypeOf<BroughtDefinition>()
})
