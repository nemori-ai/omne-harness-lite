import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as entry from '@omne-harness/file-view-contract'

it('is the shape of a file source, how two texts differ and the steps of a draft, and depends on nothing', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(manifest).toMatchObject({ dependencies: {} })
  expect(Object.keys(entry).toSorted()).toEqual([
    'FILE_VIEW_PROVIDER',
    'MOST_WRITES_ITEM',
    'bytesOf',
    'changedLines',
    'chooseSide',
    'contentOf',
    'digestOf',
    'fileSavingSettings',
    'mostWritesOf',
    'openedFile',
    'ownLines',
    'putFile',
    'reopened',
    'shownContent',
    'stepDraft',
    'storedDraft',
    'textEdits',
    'wayToKeep',
  ])
})
