/**
 * @module-tag slow
 * Two processes change one file while a third program writes into it without looking.
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { bench, clear, holdsDirectories } from './changing.ts'
import { contentOfLength, lostSilently, type Told } from './contention.ts'

const scriptAt = (name: string) => fileURLToPath(new URL(name, import.meta.url))

function run(script: string, args: readonly string[]) {
  const child = spawn(process.execPath, ['--conditions=source', scriptAt(script), ...args])
  let [out, errors] = ['', '']
  child.stdout.on('data', part => (out += part))
  child.stderr.on('data', part => (errors += part))
  const done = new Promise<readonly Told[]>((resolve, reject) => {
    child.on('close', code => {
      if (code !== 0) reject(new Error(errors))
      else
        resolve(
          out
            .trimEnd()
            .split('\n')
            .map(line => JSON.parse(line) as Told),
        )
    })
  })
  return { done, end: () => child.stdin.end() }
}

async function contend(by: 'content' | 'version') {
  const b = await bench()
  try {
    const path = join(b.dir, 'note.md')
    writeFileSync(path, contentOfLength('at first'))
    const heedless = run('heedless-child.ts', [path])
    const careful = ['one', 'two'].map(name => run('changing-child.ts', [b.base, name, by, '150']))
    const told = await Promise.all(careful.map(child => child.done))
    heedless.end()
    const all = [...told.flat(), ...(await heedless.done)]
    const count = (is: (each: Told) => boolean) => all.filter(is).length
    return {
      lost: lostSilently(all, readFileSync(path, 'utf8')),
      saved: count(each => each.kind === 'saved'),
      kept: count(each => each.kind === 'saved' && each.kept !== null),
      conflicts: count(each => each.kind === 'conflict'),
      heedless: count(each => each.kind === 'heedless'),
      names: readdirSync(b.dir),
    }
  } finally {
    await clear(b)
  }
}

it('loses nothing that anyone wrote, and says so when it had to set something aside', async ({
  skip,
}) => {
  skip(!holdsDirectories)
  const seen = await contend('content')
  expect(seen.lost).toEqual([])
  expect(seen.names).toEqual(['note.md'])
  for (const met of [seen.saved, seen.conflicts, seen.heedless]) expect(met).toBeGreaterThan(10)
  expect(seen.kept).toBeGreaterThan(0)
})

/** On the time and size no name is held and nothing is looked at again, so this is what both of them are for. */
it('loses writes without a word when it neither goes by the content nor looks at it again', async ({
  skip,
}) => {
  // What is lost here is by chance, and one volume is enough to show that the cases can tell.
  skip(!holdsDirectories || process.env['OMNE_SWAP_VOLUME'] !== undefined)
  const seen = await contend('version')
  expect(seen.lost.length).toBeGreaterThan(0)
})
