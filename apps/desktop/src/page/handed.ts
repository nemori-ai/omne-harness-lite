import { UI_ENTRIES } from '@omne-harness/ui-kit/entries'
import type { HandedEntry } from '@omne-harness/ui-kit/entries-kind'
import { version as reactVersion } from 'react'

const REACT: HandedEntry = Object.freeze({
  name: 'React',
  kind: 'object',
  says: `React ${reactVersion}, as its own documentation describes it; a drawing is written with it`,
})

/** What this application hands the code of a plugin, each name with what it is. The shell adds its own. */
export const GIVEN_ENTRIES: readonly HandedEntry[] = Object.freeze([REACT, ...UI_ENTRIES])
