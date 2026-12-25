import { execFileSync } from 'node:child_process'
import {
  chmod,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { foundName, sideNames, sidesFrom } from '../../src/content-swap/side-names.ts'
import type { HostFileDiagnostic } from '../../src/host-files.ts'
import {
  at,
  bench,
  clear,
  filesOf,
  holdsDirectories,
  mayAnything,
  sideNamesIn,
  text,
  type Bench,
} from './changing.ts'

describe('the names beside a file', () => {
  const lower = (name: string) => name.toLowerCase()

  it('have one tag for every spelling its volume takes for the same name', () => {
    expect(sideNames('Note.md', lower).tag).toBe(sideNames('note.MD', lower).tag)
    expect(sideNames('Note.md').tag).not.toBe(sideNames('note.md').tag)
    expect(sidesFrom(sideNames('Note.md', lower).held, [], lower)?.name).toBe('Note.md')
    expect(sidesFrom(sideNames('Note.md', lower).held, [])).toBeUndefined()
  })

  it('are told of a long name by the one it was written from, not by another spelling of it', () => {
    const [one, other] = [`${'N'.repeat(250)}.md`, `${'n'.repeat(250)}.md`]
    expect(sidesFrom(sideNames(one, lower).held, [other, one], lower)?.name).toBe(one)
  })

  it('leave a name that is seen within the length a name may have', () => {
    const found = foundName(`${'文'.repeat(84)}.md`)
    expect(Buffer.byteLength(found)).toBeLessThanOrEqual(255)
    expect(found).toMatch(/^文+\.omne-found-[0-9a-f]{8}$/u)
  })
})

describe.skipIf(!holdsDirectories)('what a stopped change left under the held name', () => {
  let b: Bench
  let path: string
  let held: string
  let told: HostFileDiagnostic[]

  beforeEach(async () => {
    b = await bench()
    path = join(b.dir, 'note.md')
    held = join(b.dir, sideNames('note.md').held)
    told = []
  })
  afterEach(() => clear(b))

  const files = () => filesOf(b, { diagnose: each => void told.push(each) })
  const names = async () => (await readdir(b.dir)).sort()
  const isStill = {
    'a directory': async (at: string) => (await readFile(join(at, 'in'), 'utf8')) === 'theirs',
    'a link': async (at: string) => (await readlink(at)) === 'elsewhere',
    'a pipe': async (at: string) => (await lstat(at)).isFIFO(),
    'a file that cannot be read': async (at: string) => ((await lstat(at)).mode & 0o777) === 0,
  }
  type Odd = keyof typeof isStill
  const make: Record<Odd, () => Promise<unknown>> = {
    'a directory': async () => {
      await mkdir(held)
      await writeFile(join(held, 'in'), 'theirs')
    },
    'a link': () => symlink('elsewhere', held),
    'a pipe': async () => execFileSync('mkfifo', [held]),
    'a file that cannot be read': async () => {
      await writeFile(held, 'theirs')
      await chmod(held, 0)
    },
  }
  const odds = (Object.keys(make) as Odd[]).filter(
    odd => !mayAnything || odd !== 'a file that cannot be read',
  )

  it.each(odds)('goes back to its name when that is empty: %s', async odd => {
    await make[odd]()
    await files().list(await at(b.dir))
    expect(await names()).toEqual(['note.md'])
    expect(await isStill[odd](path)).toBe(true)
    expect(told).toEqual([])
  })

  it.each(odds)('is put beside its name in sight when that is taken: %s', async odd => {
    await writeFile(path, 'now')
    await make[odd]()
    const write = { ...(await at(path)), mode: 'replace' as const, bytes: text('after') }
    expect(await files().write(write)).toMatchObject({ kind: 'done' })
    expect(await readFile(path, 'utf8')).toBe('after')
    const [, found = ''] = await names()
    expect(await names()).toHaveLength(2)
    expect(found).toMatch(/^note\.md\.omne-found-[0-9a-f]{8}$/u)
    expect(await isStill[odd](join(b.dir, found))).toBe(true)
    expect(told).toEqual([{ kind: 'leftoverFound', path, found: join(b.dir, found) }])
  })

  it('is set aside when it is a file and something odd has its name', async () => {
    await symlink('elsewhere', path)
    await writeFile(held, 'theirs')
    await files().list(await at(b.dir))
    expect(await sideNamesIn(b.dir)).toEqual([])
    expect(await readlink(path)).toBe('elsewhere')
    expect(await readdir(join(b.state, 'overwritten'))).toHaveLength(1)
  })

  it('goes when it is the very file at the name, though that cannot be read', async ({ skip }) => {
    skip(mayAnything)
    await writeFile(path, 'now')
    await link(path, held)
    await chmod(path, 0)
    await files().list(await at(b.dir))
    expect(await names()).toEqual(['note.md'])
  })

  it.skipIf(mayAnything)('is not set aside again and again when it cannot be taken', async () => {
    await writeFile(path, 'now')
    await writeFile(held, 'theirs')
    await chmod(b.dir, 0o555)
    try {
      for (let time = 0; time < 3; time++) await files().list(await at(b.dir))
      expect(await readdir(join(b.state, 'overwritten')).catch(() => [])).toEqual([])
      expect(await readFile(held, 'utf8')).toBe('theirs')
    } finally {
      await chmod(b.dir, 0o755)
    }
  })
})
