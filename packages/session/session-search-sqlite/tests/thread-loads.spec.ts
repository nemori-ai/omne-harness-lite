// @module-tag slow
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const REGISTERS = `
const { registerHooks } = await import('node:module')
const loaded = []
registerHooks({ load: (url, context, next) => (loaded.push(url), next(url, context)) })
await import(process.argv[1])
process.stdout.write(JSON.stringify(loaded))`

// A thread starts whenever a search comes after a pause: what it loads is what that search waits for.
it.each(['store.js', 'meaning/store.js'])(
  'a thread of %s loads nothing that tells languages',
  file => {
    const entry = fileURLToPath(new URL(`../dist/${file}`, import.meta.url))
    const said = execFileSync(process.execPath, ['--input-type=module', '-e', REGISTERS, entry])
    const loaded = JSON.parse(said.toString()) as string[]
    expect(loaded.some(url => url.endsWith(file))).toBe(true)
    expect(
      loaded.filter(url => /franc|session-search\/dist\/(?:index|languages)\.js/u.test(url)),
    ).toEqual([])
  },
)
