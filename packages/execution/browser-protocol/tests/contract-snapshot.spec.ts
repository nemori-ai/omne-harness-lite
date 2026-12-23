import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { checkRecorded } from '@omne-harness/public-contract/snapshot'
import { expect, it } from 'vitest'
import { browserProtocol } from '@omne-harness/browser-protocol'

const file = new URL('../contract/v2.json', import.meta.url)

it('every published revision of browser/v2 still reads as recorded (V4)', async () => {
  const problems = await checkRecorded(browserProtocol, {
    read: () => (existsSync(file) ? readFileSync(file, 'utf8') : undefined),
    write: text => writeFileSync(file, text),
    append: process.env['OMNE_CONTRACT_SNAPSHOT'] === 'append',
  })
  expect(problems).toEqual([])
})
