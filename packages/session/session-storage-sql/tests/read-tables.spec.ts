import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { expect, it } from 'vitest'
import { sessionStorageMaterials } from '../src/index.ts'
import { FIXTURE_READ_OUTPUT_LIMIT_BYTES } from './fixtures/read-limit.ts'

const handlers = sessionStorageMaterials({
  readOutputLimitBytes: FIXTURE_READ_OUTPUT_LIMIT_BYTES,
}).readHandlers.map(({ handler, moduleUrl, readTables }) => ({ handler, moduleUrl, readTables }))

// The provider lets a read see only the tables it declares, and drops what it kept of a read when one of them changes.
it.each(handlers)('$handler 的模块里点名读的表都在它的声明里', ({ moduleUrl, readTables }) => {
  const name = basename(new URL(moduleUrl).pathname).replace(/\.js$/u, '.ts')
  const source = readFileSync(new URL(`../src/worker/${name}`, import.meta.url), 'utf8')
  const named = [...source.matchAll(/\b(?:FROM|JOIN)\s+(sl_[a-z_]+)/gu)].map(match => match[1]!)
  expect(named.filter(table => !readTables.includes(table))).toEqual([])
})
