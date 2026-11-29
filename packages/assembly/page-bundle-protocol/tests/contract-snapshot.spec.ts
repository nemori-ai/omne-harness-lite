import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { checkRecorded } from '@omne-harness/public-contract/snapshot'
import { expect, it } from 'vitest'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'

const file = new URL('../contract/v1.json', import.meta.url)

it('every published revision of page-bundles/v1 still reads as recorded (V4)', async () => {
  const problems = await checkRecorded(pageBundlesProtocol, {
    read: () => (existsSync(file) ? readFileSync(file, 'utf8') : undefined),
    write: text => writeFileSync(file, text),
    append: process.env['OMNE_CONTRACT_SNAPSHOT'] === 'append',
  })
  expect(problems).toEqual([])
})
