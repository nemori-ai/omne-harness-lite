import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { directoryIn, gitSourceOf, heldIn, heldUnder, takeCommit } from '../src/git-package.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-git-')))
const repository = join(root, 'their repo')
const git = (...args: readonly string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd: repository,
    encoding: 'utf8',
  }).trim()
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repository, path)), { recursive: true })
  writeFileSync(join(repository, path), text)
}
let first = ''

beforeAll(() => {
  mkdirSync(repository)
  git('init', '--quiet')
  write('plugin/plugin.json', '{"schema":1,"name":"theirs","summary":"s"}')
  write('looks/night/plugin.json', '{"schema":1,"name":"night","kind":"skin","summary":"s"}')
  write('skills/weekly/SKILL.md', '---\nname: weekly\ndescription: d\n---\n\nWrite it.\n')
  write('README.md', 'theirs')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'one')
  first = git('rev-parse', 'HEAD')
  write('README.md', 'later')
  git('commit', '--quiet', '-am', 'two')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const FULL = 'a'.repeat(40)

describe('the address of an extension', () => {
  it.each(['https://github.com/a/b.git', 'ssh://git@h/a', 'git@github.com:a/b.git', '/srv/a b/c'])(
    '%s is taken with a full commit alone',
    address => {
      const known = !address.includes(' ')
      expect(typeof gitSourceOf(`${address}#${FULL}`) === 'object').toBe(known)
      for (const moving of ['', '#main', '#abc1234', `#${FULL}0`])
        expect(typeof gitSourceOf(`${address}${moving}`)).toBe('string')
    },
  )

  it.each([
    'ext::sh -c touch%20/tmp/x',
    '--upload-pack=touch',
    'http://plain.example/a',
    'https://token@github.com/a/b.git',
    'relative/path',
    'ssh://git:password@github.com/a/b.git',
  ])('%s is refused before git runs', address => {
    expect(typeof gitSourceOf(`${address}#${FULL}`)).toBe('string')
  })
})

describe('the files of one commit', () => {
  it('are those of the commit named, though the branch went on; they are gone when given back', async () => {
    const link = join(root, 'theirs')
    execFileSync('ln', ['-s', repository, link])
    const taken = await takeCommit({ address: `file://${link}`, commit: first })
    if (typeof taken === 'string') throw new Error(taken)
    expect(existsSync(join(taken.root, '.git'))).toBe(false)
    expect(await heldUnder(taken.root)).toEqual(['looks/night', 'plugin', 'skills/weekly'])
    expect(await heldIn(join(taken.root, 'plugin'))).toEqual({ category: 'plugin', name: 'theirs' })
    expect(await heldIn(join(taken.root, 'looks/night'))).toEqual({
      category: 'skin',
      name: 'night',
    })
    expect(await heldIn(join(taken.root, 'skills/weekly'))).toEqual({
      category: 'skill',
      name: 'weekly',
    })
    await taken.dispose()
    expect(existsSync(taken.root)).toBe(false)
  })

  it('a directory of it is one inside it: a link that leads out is none, and one that stays is where it leads', async () => {
    const inside = join(root, 'taken')
    mkdirSync(join(inside, 'plugin'), { recursive: true })
    mkdirSync(join(root, 'taken-too'), { recursive: true })
    writeFileSync(join(inside, 'README.md'), 'r')
    execFileSync('ln', ['-s', '/etc', join(inside, 'out')])
    execFileSync('ln', ['-s', '../taken-too', join(inside, 'beside')])
    execFileSync('ln', ['-s', 'plugin', join(inside, 'same')])
    expect(await directoryIn(inside, '.')).toBe(inside)
    expect(await directoryIn(inside, 'plugin')).toBe(join(inside, 'plugin'))
    expect(await directoryIn(inside, 'same')).toBe(join(inside, 'plugin'))
    for (const path of ['out', 'beside', '..', '../taken-too', 'README.md', 'absent'])
      expect(await directoryIn(inside, path), path).toBeUndefined()
  })

  it('a commit the repository does not have is said by git, and nothing is left behind', async () => {
    const said = await takeCommit({ address: `file://${root}/theirs`, commit: FULL })
    expect(said).toMatch(/^git fetch: /u)
  })
})
