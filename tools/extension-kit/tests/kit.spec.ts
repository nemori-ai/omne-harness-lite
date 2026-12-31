// @module-tag slow
// The kit says what a running omne says, and never takes what one refuses (card 2895: C6).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { speaksInside } from '@omne-harness/cli'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { snapshotFrom } from '../src/assemble.ts'
import { declarationsOf } from '../src/types.ts'
import { runKit } from '../src/main.ts'
import { offlineOf, type Snapshot } from '../src/snapshot.ts'

type Judged = Readonly<{
  category: string
  name: string
  files: Readonly<Record<string, string>>
  taken: boolean
}>
type Dump = Readonly<{ judged: readonly Judged[]; shown: Readonly<Record<string, string>> }>

const root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-kit-test-')))
let snapshot: Snapshot
let dump: Dump

// The dumps of the omne a kit is made from. `assemble` gives them, and writes no kit when a case here fails.
const DUMPS = process.env['OMNE_KIT_DUMPS']
beforeAll(() => {
  if (DUMPS === undefined) return
  snapshot = snapshotFrom(DUMPS, 'a'.repeat(40))
  dump = JSON.parse(readFileSync(join(DUMPS, 'server.json'), 'utf8')) as Dump
})
beforeEach(({ skip }) => skip(DUMPS === undefined, 'OMNE_KIT_DUMPS names the dumps to judge by'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const kit = (...args: readonly string[]) => runKit(snapshot, args)
const placed = ({ category, name, files }: Judged): string => {
  const directory = join(realpathSync(mkdtempSync(join(root, `${category}-`))), name)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), text)
  }
  return directory
}

describe('the kit, against the omne it was made from', { tags: ['slow'] }, () => {
  it('shows every server point in the words that omne shows it, but for the revision', async () => {
    const { client: _, ...withoutClient } = snapshot
    const alone = offlineOf(withoutClient)
    // Where the tenant asked for holds some of its own, what is placed there now is not what the kit was made from.
    const words = (text: string, own: boolean) =>
      (own ? text.slice(0, text.indexOf('\nnow:')) : text).replaceAll(/tree rev \S+/gu, 'tree rev')
    const names = Object.keys(dump.shown)
    expect(names.length).toBeGreaterThan(50)
    for (const name of names) {
      const answer = await alone.points('show', { name })
      const here = dump.shown[name] ?? ''
      const own = / this tenant |… \d+ more placed now/u.test(here)
      expect('ok' in answer ? words(answer.ok, own) : answer, name).toBe(words(here, own))
    }
  })

  it('takes nothing that omne refuses, and refuses nothing that it takes', async () => {
    const told: Record<string, unknown> = {}
    for (const each of dump.judged) {
      const { category, name, taken } = each
      const directory = placed(each)
      const { code } = await kit('check', directory, '--as', `${category}:${name}`)
      if (taken ? code === 1 : code === 0)
        told[name] = { taken, code, said: await kit('check', directory) }
    }
    expect(told).toEqual({})
    expect(dump.judged.filter(each => !each.taken).length).toBeGreaterThan(5)
    expect(dump.judged.filter(each => each.taken).length).toBeGreaterThan(5)
  })
})

describe('an author with the kit alone', () => {
  it('starts from an exemplar, is taken, and is told what it was written for', async () => {
    const directory = join(realpathSync(mkdtempSync(join(root, 'new-'))), 'my-board')
    expect((await kit('new', directory)).code).toBe(0)
    const read = () =>
      JSON.parse(readFileSync(join(directory, 'plugin.json'), 'utf8')) as {
        name: string
        writtenFor: Record<string, string>
      }
    const manifest = read()
    expect(manifest.name).toBe('my-board')
    expect(manifest.writtenFor['shell.pages']).toMatch(/^\d+\.\d+$/u)
    const same = await kit('check', directory)
    expect(same.code, same.out).toBe(0)
    expect(same.out).not.toContain('It was written for')
    manifest.writtenFor = { 'shell.pages': '9.1', 'shell.actions': '1.99' }
    writeFileSync(join(directory, 'plugin.json'), JSON.stringify(manifest))
    const apart = await kit('check', directory)
    expect(apart.code).toBe(0)
    expect(apart.out).toContain('It was written for shell.pages 9.1, and here it is ')
    expect(apart.out).toContain('shell.actions 1.99')
    expect((await kit('stamp', directory)).code).toBe(0)
    expect(read().writtenFor['shell.pages']).not.toBe('9.1')
    expect((await kit('new', directory)).code).toBe(1)
  })

  it('takes a skill by the name it writes, whatever its directory is called, as omne ext add does', async () => {
    const at = join(realpathSync(mkdtempSync(join(root, 'skill-'))), 'some-checkout')
    mkdirSync(at)
    writeFileSync(join(at, 'SKILL.md'), '---\nname: weekly\ndescription: d\n---\n\nWrite it.\n')
    const said = await kit('check', at)
    expect(said.code, said.out).toBe(0)
    expect(said.out).toContain('weekly')
  })

  it('answers 3 for what cannot be told without an omne, and says who can tell', async () => {
    const files = {
      'plugin.json': JSON.stringify({
        schema: 1,
        name: 'later',
        summary: 's',
        server: { members: [{ point: 'later.points', key: 'a', data: {} }] },
      }),
    }
    const absent = placed({ category: 'plugin', name: 'later', files, taken: false })
    expect(await kit('check', absent)).toMatchObject({ code: 3 })
    const data = join(root, 'search.json')
    writeFileSync(data, '{}')
    const search = await kit('check', '--as', 'web-search:mine', '--data', data)
    expect([1, 3]).toContain(search.code)
    writeFileSync(data, '{"name":"docs","transport":"streamable-http","auth":"none"}')
    expect(await kit('check', '--as', 'mcp:docs', '--data', data)).toMatchObject({ code: 0 })
    writeFileSync(data, '{"name":"docs","transport":"stdio","auth":"none"}')
    expect(await kit('check', '--as', 'mcp:docs', '--data', data)).toMatchObject({ code: 1 })
  })

  it('answers every question with no tool of the agents named, and a wrong use with its usage', async () => {
    const names = [...offlineOf(snapshot).versions.keys()]
    const asked = [
      ['tree'],
      ['categories'],
      ['find', 'a', 'page', 'in', 'the', 'sidebar'],
      ...offlineOf(snapshot)
        .categories.view.list(null)
        .map(({ category }) => ['help', category]),
      ...names.map(name => ['show', name]),
    ]
    const inside: string[] = []
    for (const words of asked) {
      const { code, out = '' } = await kit(...words)
      expect(code, words.join(' ')).toBe(0)
      if (speaksInside(out)) inside.push(words.join(' '))
    }
    expect(inside).toEqual([])
    const page = await kit('show', 'shell.pages')
    expect(page.out).toMatch(/^plugins: open\. A member gives code/mu)
    expect((await kit('show', 'shell.gate')).out).toMatch(/^plugins: closed\. /mu)
    for (const wrong of [['fnd'], ['show'], ['check'], ['tree', '--sied', 'server']])
      expect(await kit(...wrong)).toMatchObject({
        code: 2,
        err: expect.stringContaining('kit find'),
      })
  })

  it('has types a strict compiler takes, with the fields of a page in them', () => {
    const text = declarationsOf(snapshot)
    const file = join(root, 'omne.d.ts')
    writeFileSync(file, text)
    const tsc = join(import.meta.dirname, '../node_modules/.bin/tsc')
    const ran = spawnSync(tsc, ['--noEmit', '--strict', '--types', '', file], { encoding: 'utf8' })
    expect(ran.stdout).toBe('')
    expect(text).toMatch(/"shell\.pages": \{/u)
  })
})
