import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as entry from '@omne-harness/file-view-contract'

it('is the shape of a file source and the steps of a draft, and depends on nothing', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(manifest).toMatchObject({ dependencies: {} })
  expect(Object.keys(entry).toSorted()).toEqual([
    'bytesOf',
    'chooseSide',
    'contentOf',
    'digestOf',
    'openedFile',
    'ownLines',
    'reopened',
    'shownContent',
    'stepDraft',
    'storedDraft',
    'textEdits',
    'wayToKeep',
  ])
})
