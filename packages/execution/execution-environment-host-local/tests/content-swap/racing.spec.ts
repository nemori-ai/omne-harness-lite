/**
 * @module-tag slow
 * Several processes write, change in batches, remove, make and move the files of one directory, and are killed at any moment.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { at, bench, clear, filesOf, holdsDirectories } from './changing.ts'
import { lostInRace, type Raced } from './racing.ts'

const child = fileURLToPath(new URL('racing-child.ts', import.meta.url))
const FOR_MS = Number(process.env['OMNE_RACE_MS'] ?? 6_000)
const AT_ONCE = 6

it('says a loss when there is one', () => {
  const told: Raced[] = [
    { kind: 'done', wrote: 'one', over: null },
    { kind: 'trying', wrote: 'two', over: 'one' },
  ]
  expect(lostInRace(told, new Set())).toEqual(['one'])
  expect(lostInRace(told, new Set(['two']))).toEqual([])
  const removing: Raced = { kind: 'trying', wrote: null, over: 'one' }
  const refused: Raced = { kind: 'refused', wrote: null, over: null }
  expect(lostInRace([told[0]!, removing], new Set())).toEqual([])
  expect(lostInRace([told[0]!, removing, refused], new Set())).toEqual(['one'])
})

it('loses nothing of what was written, whatever else is done and whoever is killed', async ({
  skip,
}) => {
  skip(!holdsDirectories)
  const b = await bench()
  const told: Raced[] = []
  const errors: string[] = []
  let kills = 0
  try {
    for (const name of ['a', 'b']) await writeFile(join(b.dir, name), `at first ${name}`)
    let isOver = false
    const running = new Set<ChildProcess>()
    const keepOne = async (at: number) => {
      for (let turn = 0; !isOver; turn++) {
        const each = spawn(process.execPath, [
          '--conditions=source',
          child,
          b.base,
          `${at}.${turn}`,
        ])
        running.add(each)
        let out = ''
        each.stdout.on('data', part => (out += part))
        each.stderr.on('data', part => errors.push(String(part)))
        const ended = new Promise(resolve => each.on('close', resolve))
        await Promise.race([ended, delay(400 + Math.random() * 1_200)])
        if (each.kill('SIGKILL')) kills++
        await ended
        running.delete(each)
        // The last line may be cut short where it was killed.
        for (const line of out.split('\n').slice(0, -1)) told.push(JSON.parse(line) as Raced)
      }
    }
    const all = Array.from({ length: AT_ONCE }, (_, at) => keepOne(at))
    await delay(FOR_MS)
    isOver = true
    await Promise.all(all)

    const listed = await filesOf(b).list(await at(b.dir))
    expect(listed.kind).toBe('done')
    const names = await readdir(b.dir)
    expect(names.filter(name => name.startsWith('.omne-'))).toEqual([])
    const aside = join(b.state, 'overwritten')
    const kept = (await readdir(aside).catch(() => [])).filter(name => !name.startsWith('.part-'))
    const there = await Promise.all([
      ...names.map(name => readFile(join(b.dir, name), 'utf8')),
      // One that a later copy takes the place of is killed half gone at times: it holds nothing any more.
      ...kept.map(name => readFile(join(aside, name, 'content'), 'utf8').catch(() => '')),
    ])
    const done = told.filter(({ kind }) => kind === 'done').length
    if (process.env['OMNE_RACE_MS'] !== undefined)
      process.stdout.write(`race: done ${done}, kills ${kills}, set aside ${kept.length}\n`)
    expect(errors).toEqual([])
    expect(lostInRace(told, new Set(there))).toEqual([])
    expect(done).toBeGreaterThan(20)
    expect(kills).toBeGreaterThan(10)
  } finally {
    await clear(b)
  }
}, 600_000)
