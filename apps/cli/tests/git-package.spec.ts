import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  directoryIn,
  gitSourceOf,
  heldIn,
  heldOf,
  heldUnder,
  takeCommit,
} from '../src/git-package.ts'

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
afterEach(() => vi.unstubAllEnvs())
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

  it('what is wrong with one is said: no commit, no address git takes, a login in it', () => {
    const address = 'https://github.com/a/b.git'
    expect(gitSourceOf(`${address}#${'0'.repeat(64)}`)).toEqual({ address, commit: '0'.repeat(64) })
    expect(gitSourceOf(address)).toContain(`write the full commit after #, such as ${address}#`)
    expect(gitSourceOf(`${address}#${'g'.repeat(64)}`)).toContain('a branch or a tag can move')
    expect(gitSourceOf(`near/by#${FULL}`)).toContain('"near/by" is not an address git takes here')
    expect(gitSourceOf(`https://t@github.com/a#${FULL}`)).toContain('the address carries a login')
  })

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
    const places = join(root, 'places')
    mkdirSync(places)
    vi.stubEnv('TMPDIR', places)
    const said = await takeCommit({ address: `file://${root}/theirs`, commit: FULL })
    expect(said).toMatch(/^git fetch: \S/u)
    expect(readdirSync(places)).toEqual([])
  })

  it('no hook runs while they are taken, whatever this machine sets for its own repositories', async () => {
    const template = join(root, 'template')
    const ran = join(root, 'a-hook-ran')
    mkdirSync(join(template, 'hooks'), { recursive: true })
    writeFileSync(join(template, 'hooks/post-checkout'), `#!/bin/sh\ntouch '${ran}'\n`, {
      mode: 0o755,
    })
    vi.stubEnv('GIT_TEMPLATE_DIR', template)
    const taken = await takeCommit({ address: `file://${root}/theirs`, commit: first })
    if (typeof taken === 'string') throw new Error(taken)
    await taken.dispose()
    expect(existsSync(ran)).toBe(false)
  })
})

describe('what a directory says it is', () => {
  it('a skill is what the front matter that opens its file names, quoted or not', () => {
    const named = (skill: string) => heldOf({ skill })?.name
    expect(named('---\ndescription: d\nname: "weekly-note"\n---\n')).toBe('weekly-note')
    expect(named("---\r\nname: 'weekly'\r\n---\r\n")).toBe('weekly')
    expect(named('---\nname:weekly\n---\n')).toBe('weekly')
    expect(named('# Notes\n---\nname: weekly\n---\n')).toBeUndefined()
    expect(named('---\nfull name: weekly\n---\n')).toBeUndefined()
    expect(named('---\nname: weekly note\n---\n')).toBeUndefined()
    expect(heldOf({})).toBeUndefined()
  })

  it('a manifest that cannot be read, or names nothing, says nothing', () => {
    for (const manifest of ['{', 'null', '{"name":1}'])
      expect(heldOf({ manifest }), manifest).toBeUndefined()
  })

  it('a repository that is itself one is found at its root, and what it installed is not looked into', async () => {
    const own = join(root, 'own')
    for (const at of ['node_modules/other', 'z', 'a']) mkdirSync(join(own, at), { recursive: true })
    for (const at of ['node_modules/other', 'z', 'a'])
      writeFileSync(join(own, at, 'plugin.json'), '{"name":"x"}')
    expect(await heldUnder(own)).toEqual(['a', 'z'])
    writeFileSync(join(own, 'plugin.json'), '{"name":"own"}')
    expect(await heldUnder(own)).toEqual(['.'])
  })
})
