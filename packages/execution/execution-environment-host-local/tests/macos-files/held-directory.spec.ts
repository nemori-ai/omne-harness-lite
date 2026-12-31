import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HeldDirectory, Turns } from '../../src/content-swap/held-directory.ts'
import { CHANGE_HELPERS, startChangeHelper } from '../../src/macos-files/change-helper.ts'
import { heldAs } from '../../src/macos-files/held-as.ts'
import { fold, hold, swapWayAt } from '../../src/macos-files/held-directory.ts'
import { filesHelper } from '../../src/macos-files/helper-program.ts'
import { takeTurns } from '../../src/macos-files/name-turns.ts'
import { probeMacosFilesPrerequisite } from '../../src/macos-files/prerequisite.ts'

const run = (file: string, ...args: readonly string[]) =>
  execFileSync(file, args, { encoding: 'utf8' })

describe('a directory held open on macOS', { skip: process.platform !== 'darwin' }, () => {
  let base: string
  let parent: HeldDirectory
  let turns: Turns

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'held-directory-')))
    parent = await hold(base, { followLast: true })
    turns = (await takeTurns([{ parent, tag: 'all' }], 10_000))!
    expect(turns).toBeDefined()
  })
  afterEach(async () => {
    turns.release()
    await parent.close()
    run('/bin/chmod', '-R', '-N', base)
    run('/usr/bin/chflags', '-R', 'nouchg', base)
    await rm(base, { recursive: true, force: true })
  })

  const at = (name: string) => join(base, name)
  const place = (name: string) => ({ parent, name })
  const there = async () => (await readdir(base)).sort()
  const text = (name: string) => readFile(at(name), 'utf8')

  it('exchanges what two names have, whatever that is, and needs both to be there', async () => {
    await writeFile(at('a'), 'A')
    await mkdir(at('b'))
    await parent.exchange('a', 'b')
    expect(await text('b')).toBe('A')
    expect((await lstat(at('a'))).isDirectory()).toBe(true)
    await expect(parent.exchange('b', 'none')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await text('b')).toBe('A')
  })

  it('moves to a free name in one step and takes no name over, not even of an empty directory', async () => {
    await writeFile(at('a'), 'A')
    await writeFile(at('b'), 'B')
    await mkdir(at('empty'))
    await mkdir(at('full'))
    expect(parent.movesAtOnce).toBe(true)
    for (const [from, to] of [
      ['a', 'b'],
      ['full', 'empty'],
      ['a', 'empty'],
    ] as const)
      await expect(parent.moveToFree(from, place(to))).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await parent.moveToFree('a', place('c'))).toBe('moved')
    expect(await there()).toEqual(['b', 'c', 'empty', 'full'])
  })

  it('spells a name in another way as a move of the file to itself', async () => {
    await writeFile(at('note.md'), 'A')
    expect(await parent.moveToFree('note.md', place('Note.md'))).toBe('moved')
    expect(await there()).toEqual(['Note.md'])
  })

  it('moves over a file, gives a second name, and removes files and empty directories', async () => {
    await writeFile(at('a'), 'A')
    await writeFile(at('b'), 'B')
    await parent.moveOver('a', place('b'))
    expect(await text('b')).toBe('A')
    await parent.addName('b', 'c')
    expect((await lstat(at('c'))).nlink).toBe(2)
    await parent.remove('b')
    await parent.makeDirectory('d')
    await expect(parent.remove('d')).rejects.toMatchObject({ code: 'EPERM' })
    await parent.removeDirectory('d')
    expect(await there()).toEqual(['c'])
    await parent.sync()
  })

  it('goes on in the directory it holds when that is renamed or another takes its name', async () => {
    const inner = at('inner')
    await mkdir(inner)
    const held = await parent.enter('inner')
    try {
      await writeFile(join(inner, 'a'), 'A')
      await rename(inner, at('moved'))
      await mkdir(inner)
      await held.moveOver('a', { parent: held, name: 'b' })
      expect((await held.look('b')).size).toBe(1n)
      expect(await readdir(at('moved'))).toEqual(['b'])
      expect(await readdir(inner)).toEqual([])
      expect(await held.whereabouts()).toEqual({ path: at('moved'), isExact: true })
    } finally {
      await held.close()
    }
  })

  it('works in a directory whose path is longer than a path may be', async () => {
    const held = [parent]
    for (let depth = 0; depth < 8; depth++) {
      const deepest = held[0]!
      await deepest.makeDirectory('d'.repeat(200))
      held.unshift(await deepest.enter('d'.repeat(200)))
    }
    const [deepest] = held as [HeldDirectory]
    const file = await deepest.open('a', 0x0a01, 0o600)
    await file.close()
    await deepest.moveOver('a', { parent: deepest, name: 'b' })
    expect((await deepest.names()).map(String)).toEqual(['b'])
    await deepest.remove('b')
    for (const [index, each] of held.entries()) {
      if (each !== parent) await each.close()
      if (index > 0) await each.removeDirectory('d'.repeat(200))
    }
  })

  it('follows no link at a name', async () => {
    await writeFile(at('a'), 'A')
    await symlink('a', at('link'))
    await expect(parent.open('link', 0)).rejects.toMatchObject({ code: 'ELOOP' })
    expect((await parent.look('link')).isSymbolicLink()).toBe(true)
    await expect(hold(at('link'), { followLast: false })).rejects.toThrow()
  })

  it('says before anything is made that a file may not be taken from its name', async () => {
    for (const name of ['free', 'locked', 'kept', 'read-only']) await writeFile(at(name), name)
    run('/usr/bin/chflags', 'uchg', at('locked'))
    run('/bin/chmod', '+a', 'everyone deny delete', at('kept'))
    run('/bin/chmod', '444', at('read-only'))
    await parent.mayTake('free')
    await parent.mayTake('read-only')
    for (const name of ['locked', 'kept'])
      await expect(parent.mayTake(name)).rejects.toMatchObject({
        code: expect.stringMatching(/EACCES|EPERM/u),
      })
    await expect(parent.mayTake('none')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('lets a file go that its directory gave a refusal of', async () => {
    run('/bin/chmod', '+a', 'everyone deny delete,file_inherit', base)
    await writeFile(at('own'), 'mine')
    await expect(parent.remove('own')).rejects.toMatchObject({ code: 'EACCES' })
    await parent.loosen('own')
    await parent.remove('own')
    expect(await there()).toEqual([])
  })

  it('carries over what the system keeps of a file beside its content', async () => {
    await writeFile(at('was'), 'before')
    await utimes(at('was'), 1_000_000, 1_000_000)
    run('/usr/bin/xattr', '-w', 'com.apple.metadata:_kMDItemUserTags', 'red', at('was'))
    run('/bin/chmod', '+a', 'everyone allow read', at('was'))
    run('/usr/bin/chflags', 'hidden', at('was'))
    await writeFile(at('new'), 'after')
    run('/bin/chmod', '+a', 'everyone deny delete', at('new'))
    await parent.copyTraits('was', 'new')
    expect(run('/usr/bin/xattr', '-p', 'com.apple.metadata:_kMDItemUserTags', at('new'))).toBe(
      'red\n',
    )
    const listed = run('/bin/ls', '-leO', at('new'))
    expect(listed).toMatch(/hidden/u)
    expect(listed).toMatch(/everyone allow read/u)
    expect(listed).not.toMatch(/deny delete/u)
    expect((await lstat(at('new'))).birthtimeMs).toBe((await lstat(at('was'))).birthtimeMs)
    expect(await text('new')).toBe('after')
  })

  it('knows a volume that exchanges names, asked in a change, outside of one, and by an open file', async () => {
    expect(await parent.swapWay()).toBe('exchange')
    const other = await hold(base, { followLast: true })
    const file = await open(base)
    try {
      expect(await other.swapWay()).toBe('exchange')
      expect(await swapWayAt(file)).toBe('exchange')
      await expect(other.remove('a')).rejects.toThrow('only in its turn')
    } finally {
      await file.close()
      await other.close()
    }
  })

  it('gives a turn to one at a time, and to any other name meanwhile', async () => {
    const other = await hold(base, { followLast: true })
    try {
      expect(await takeTurns([{ parent: other, tag: 'all' }], 50)).toBeUndefined()
      const beside = await takeTurns([{ parent: other, tag: 'other' }], 50)
      expect(beside).toBeDefined()
      const within = await takeTurns([{ parent, tag: 'more' }], 50)
      expect(heldAs(parent).helper).toBeDefined()
      expect(await takeTurns([{ parent: other, tag: 'more' }], 50)).toBeUndefined()
      within?.release()
      beside?.release()
      const waiting = takeTurns(
        [
          { parent: other, tag: 'all' },
          { parent: other, tag: 'more' },
        ],
        5_000,
      )
      turns.release()
      const next = await waiting
      expect(next).toBeDefined()
      next?.release()
    } finally {
      await other.close()
    }
  })

  it('does no call once its helper is gone, and says that it did none', async () => {
    await writeFile(at('a'), 'A')
    const { helper } = heldAs(parent)
    helper?.end()
    await helper?.gone
    await expect(parent.remove('a')).rejects.toMatchObject({ code: 'ECANCELED' })
    expect(await there()).toEqual(['a'])
  })

  it('has room for so many changes at once, and for one more when one of them is done', async () => {
    turns.release()
    const all = await Promise.all(
      Array.from({ length: CHANGE_HELPERS }, () => startChangeHelper(5_000)),
    )
    expect(all.every(helper => helper !== undefined)).toBe(true)
    expect(await startChangeHelper(20)).toBeUndefined()
    const next = startChangeHelper(5_000)
    all[0]?.end()
    expect(await next).toBeDefined()
    ;(await next)?.end()
    for (const helper of all) helper?.end()
    await Promise.all(all.map(helper => helper?.gone))
  })

  it('makes its helper again when that has been cleared away', async () => {
    const program = await filesHelper()
    if (program.kind !== 'ready') throw new Error(program.missing)
    const aside = `${program.path}-aside`
    await rename(program.path, aside)
    try {
      expect(await probeMacosFilesPrerequisite()).toBe('satisfied')
    } finally {
      await rename(aside, program.path)
    }
  })

  it('has its turns free again as soon as the process that held them is killed', async () => {
    turns.release()
    const child = spawn(
      process.execPath,
      ['--conditions=source', fileURLToPath(new URL('turns-child.ts', import.meta.url)), base],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    await once(child.stdout, 'data')
    expect(await takeTurns([{ parent, tag: 'all' }], 50)).toBeUndefined()
    child.kill('SIGKILL')
    turns = (await takeTurns([{ parent, tag: 'all' }], 2_000))!
    expect(turns).toBeDefined()
  })

  it('takes two spellings for one name wherever the volume does', async () => {
    const letters = [0x41, 0xc0, 0xdf, 0x130, 0x131, 0x17f, 0x1c4, 0x1e9e, 0x345, 0x3a3, 0x3c2]
    for (let code = 0x100; code < 0x250; code++) letters.push(code)
    for (let code = 0x370; code < 0x530; code++) letters.push(code)
    for (let code = 0x1e00; code < 0x2000; code += 3) letters.push(code)
    letters.push(0x212a, 0x212b, 0x2126, 0xac00, 0xfb03, 0x10400)
    const told: string[] = []
    for (const code of letters) {
      const name = `x${String.fromCodePoint(code)}`
      const spellings = new Set(
        [name, name.toLowerCase(), name.toUpperCase()].flatMap(each => [
          each,
          each.normalize('NFC'),
          each.normalize('NFD'),
        ]),
      )
      const own = await writeFile(at(name), '').then(
        () => lstat(at(name)),
        () => undefined,
      )
      if (own === undefined) continue
      for (const each of spellings) {
        const found = await lstat(at(each)).catch(() => undefined)
        if (found?.ino === own.ino && fold(each) !== fold(name)) told.push(`${name} ${each}`)
      }
      await rm(at(name))
    }
    expect(told).toEqual([])
  })

  it('refuses what the permissions of the directory refuse', async () => {
    await writeFile(at('a'), 'A')
    await chmod(base, 0o555)
    try {
      await expect(parent.mayTake('a')).rejects.toMatchObject({ code: 'EACCES' })
      await expect(parent.remove('a')).rejects.toMatchObject({ code: 'EACCES' })
    } finally {
      await chmod(base, 0o755)
    }
  })
})
