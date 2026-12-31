import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { checkRecorded } from '@omne-harness/public-contract/snapshot'
import { expect, it } from 'vitest'
import { longRunProtocol } from '@omne-harness/long-run-protocol'

const file = new URL('../contract/v1.json', import.meta.url)

it('every published revision of long-run/v1 still reads as recorded', async () => {
  const problems = await checkRecorded(longRunProtocol, {
    read: () => (existsSync(file) ? readFileSync(file, 'utf8') : undefined),
    write: text => writeFileSync(file, text),
    append: process.env['OMNE_CONTRACT_SNAPSHOT'] === 'append',
  })
  expect(problems).toEqual([])
})
