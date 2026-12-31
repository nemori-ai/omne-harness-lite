import { readingRecordProblems } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import { ACCOUNTING, FAMILIES, ROOT } from './support/recordings.ts'

it('asks every model as it was asked when recorded, and reads its answer the same', async () => {
  expect(await readingRecordProblems(FAMILIES, ROOT, ACCOUNTING)).toEqual([])
})
