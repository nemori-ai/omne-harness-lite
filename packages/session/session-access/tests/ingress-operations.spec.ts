// @module-tag source-text
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SOURCE = join(import.meta.dirname, '../src')

// Session derives the operations of an input from its accept id; a second derivation here could drift.
it('takes the operations of an input sent through the entry from the Session contract only', () => {
  const found = readdirSync(SOURCE)
    .filter(name => name.endsWith('.ts'))
    .filter(name => readFileSync(join(SOURCE, name), 'utf8').includes('INGRESS_FAMILIES.accept'))
  expect(found).toEqual([])
})
