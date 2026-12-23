import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const appDir = join(import.meta.dirname, '..')
const sources = ['native', join('src', 'page')].flatMap(directory =>
  readdirSync(join(appDir, directory)).map(name => join(appDir, directory, name)),
)
const HOST = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|cn|ai|co|me|tv)\b/giu
/** A mark of a human check looked for on any page, not a site treated its own way. */
const MARKS = ['challenges.cloudflare.com']

// A browser that names itself differently to some sites needs a list of them, and the list is never whole.
it('names no site: every page meets the same browser', () => {
  expect(sources.length).toBeGreaterThan(5)
  const named = sources.flatMap(path => readFileSync(path, 'utf8').match(HOST) ?? [])
  expect(named.filter(host => !MARKS.includes(host))).toEqual([])
})
