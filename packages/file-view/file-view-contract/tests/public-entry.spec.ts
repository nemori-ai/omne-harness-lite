import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import * as entry from '@omne-harness/file-view-contract'

it('is the shape of a file source, how two texts differ, the steps of a draft and what a file opens in, and depends on nothing', () => {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  )
  expect(manifest).toMatchObject({ dependencies: {} })
  expect(Object.keys(entry).toSorted()).toEqual([
    'AS_TEXT',
    'FILE_VIEW_PROVIDER',
    'MOST_WRITES_ITEM',
    'SNIFFED_BYTES',
    'VIEW_KEY',
    'bytesAreText',
    'bytesOf',
    'candidatesOf',
    'chooseSide',
    'chooseView',
    'contentOf',
    'digestOf',
    'fileSavingSettings',
    'goOn',
    'hasEnding',
    'mostWritesOf',
    'openedFile',
    'ownLines',
    'pickFor',
    'pickKeysOf',
    'putFile',
    'readPicks',
    'reopened',
    'sameView',
    'shownContent',
    'stepDraft',
    'storedDraft',
    'textEdits',
    'viewKeysOf',
    'wayToKeep',
    'writtenPicks',
  ])
})
