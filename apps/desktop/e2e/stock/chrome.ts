import { existsSync } from 'node:fs'
import { chromium } from '@playwright/test'

export const NO_CHROME =
  'no Chrome here, which is what draws the page: run `pnpm --filter @omne-harness/desktop exec playwright install chromium`, or name one in OMNE_WALK_CHROME'

/** One that is named is the one that is meant: no other stands in for it. */
export function chromeHere(): string | undefined {
  const named = process.env['OMNE_WALK_CHROME']
  const known = named
    ? [named]
    : [
        chromium.executablePath(),
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
      ]
  return known.find(existsSync)
}

if (import.meta.main && chromeHere() === undefined) {
  process.stderr.write(`${NO_CHROME}\n`)
  process.exitCode = 1
}
