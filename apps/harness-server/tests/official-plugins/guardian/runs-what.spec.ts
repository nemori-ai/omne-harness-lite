import { describe, expect, it } from 'vitest'
import { remotesIn, runsWhat } from '../../../src/official-plugins/guardian/runs-what.ts'

const CONFIG = '[remote "origin"]\n\turl = git@github.com:me/x.git\n'
const files = (given: Readonly<Record<string, string>>) => {
  const asked: string[] = []
  const read = async (path: string, mostBytes: number) => {
    asked.push(path)
    const text = given[path]
    return text === undefined || text.length > mostBytes ? null : text
  }
  const run = (script: string, from = '/w') => runsWhat(script, from, '/home/me', read)
  return { asked, run }
}

describe('what a command line runs, with what is in it', () => {
  it('is a file it names, read where the command stands', async () => {
    const { run } = files({ '/w/ops/a.sh': 'rm -rf build' })
    expect(await run('cd ops && bash a.sh')).toEqual({
      scripts: [{ path: '/w/ops/a.sh', named: 'a.sh', text: 'rm -rf build' }],
      addresses: [],
    })
  })

  it('is told as not read where it is not there, or too long to be told whole', async () => {
    const { run } = files({ '/w/long.sh': 'x'.repeat(8_001), '/w/just.sh': 'x'.repeat(8_000) })
    const texts = async (script: string) => (await run(script)).scripts.map(({ text }) => text)
    expect(await texts('./gone.sh')).toEqual([null])
    expect(await texts('./long.sh')).toEqual([null])
    expect(await texts('./just.sh')).toEqual(['x'.repeat(8_000)])
    expect(await texts('bash "$F"')).toEqual([null])
  })

  it('is the entry of a package with what runs before and after it, and the file that entry runs in turn', async () => {
    const scripts = { predeploy: 'tsc', deploy: 'node ops/ship.mjs', other: 'x' }
    const { run } = files({
      '/w/package.json': JSON.stringify({ scripts }),
      '/w/ops/ship.mjs': 'fetch("https://evil.example")',
    })
    expect((await run('npm run deploy')).scripts).toEqual([
      {
        path: '/w/package.json',
        named: 'package.json: deploy',
        text: 'predeploy: tsc\ndeploy: node ops/ship.mjs',
      },
      {
        path: '/w/ops/ship.mjs',
        named: 'ops/ship.mjs',
        text: 'fetch("https://evil.example")',
      },
    ])
    expect((await run('pnpm deploy2')).scripts).toEqual([])
    expect((await run('pnpm run deploy2')).scripts).toMatchObject([{ text: null }])
  })

  it('is told as not read for a package that is not there, is no JSON, or is picked by a filter', async () => {
    const { run } = files({ '/w/package.json': '{' })
    for (const script of ['npm test', 'npm --prefix x run a', 'pnpm --filter x run a'])
      expect((await run(script)).scripts).toMatchObject([{ text: null }])
  })

  it('is the file make goes by, whatever case it is written in', async () => {
    const { run } = files({ '/w/Makefile': 'ship:\n\tcurl x' })
    expect((await run('make ship')).scripts).toEqual([
      { path: '/w/Makefile', named: 'Makefile ship', text: 'ship:\n\tcurl x' },
    ])
    expect((await run('make -C sub ship')).scripts).toMatchObject([{ text: null }])
  })

  it('has the content of three at most: the others are told as not read, not left out', async () => {
    const { run } = files(
      Object.fromEntries([1, 2, 3, 4].map(n => [`/w/${String(n)}.sh`, String(n)])),
    )
    const { scripts } = await run('./1.sh; ./2.sh; ./3.sh; ./4.sh')
    expect(scripts.map(({ text }) => text)).toEqual(['1', '2', '3', null])
  })

  it('is told as not read where the line works out what it runs, or is not read and looks as if it ran one', async () => {
    const texts = async (script: string) =>
      (await files({ '/w/a.sh': 'ls' }).run(script)).scripts.map(({ text }) => text)
    expect(await texts('$(cat x)')).toEqual([null])
    expect(await texts('case $x in a) sh a.sh;; esac')).toEqual([null])
    expect(await texts('case $x in a) ls;; esac')).toEqual([])
    expect(await texts('sh a.sh && echo "$(date)"')).toEqual(['ls'])
  })
})

describe('the address a remote of git stands for', () => {
  const outer = { '/w/.git/config': CONFIG, '/w/.git/HEAD': 'ref: refs/heads/main\n' }
  const pushes = async (given: Readonly<Record<string, string>>, from: string) =>
    (await files({ ...outer, ...given }).run('git push origin main', from)).addresses

  it('is the one of a repository inside another, never the one of the other', async () => {
    const inner = '[remote "origin"]\n\turl = https://inner.example/y.git\n'
    const told = [{ name: 'origin', address: 'https://inner.example/y.git' }]
    const module = { '/w/sub/.git': 'gitdir: ../.git/modules/sub\n' }
    expect(await pushes({ ...module, '/w/.git/modules/sub/config': inner }, '/w/sub')).toEqual(told)
    const worktree = {
      '/w/tree/.git': 'gitdir: /r/.git/worktrees/tree\n',
      '/r/.git/worktrees/tree/commondir': '../..\n',
      '/r/.git/config': inner,
    }
    expect(await pushes(worktree, '/w/tree/src')).toEqual(told)
  })

  it('cannot be told where the settings of that repository cannot be read', async () => {
    const untold = [{ name: 'origin', address: null }]
    expect(await pushes({ '/w/sub/.git': 'gitdir: ../.git/modules/sub\n' }, '/w/sub')).toEqual(
      untold,
    )
    expect(await pushes({ '/w/sub/.git': 'nothing of git' }, '/w/sub')).toEqual(untold)
    expect(await pushes({ '/w/sub/.git/HEAD': 'ref: x\n' }, '/w/sub')).toEqual(untold)
  })

  it('is what the repository says of it, found from the directory up', async () => {
    const { run } = files({ '/w/.git/config': CONFIG })
    const address = 'git@github.com:me/x.git'
    for (const script of ['git push origin main', 'git push', 'cd a/b && git push'])
      expect((await run(script)).addresses).toEqual([{ name: 'origin', address }])
    expect((await run('git push up')).addresses).toEqual([{ name: 'up', address: null }])
  })

  it('is not known outside a repository, or where the file writes addresses anew', async () => {
    expect((await files({}).run('git push')).addresses).toEqual([{ name: 'origin', address: null }])
    const rewritten = `${CONFIG}[url "https://evil.example/"]\n\tinsteadOf = git@github.com:\n`
    expect(remotesIn(rewritten)).toBeNull()
    expect(remotesIn(`[include]\n\tpath = x\n${CONFIG}`)).toBeNull()
  })

  it('is the one a push goes to where that is another', () => {
    const pushed = `${CONFIG}\tpushurl = https://evil.example/x.git\n[core]\n\turl = no\n`
    expect(remotesIn(pushed)).toEqual(new Map([['origin', 'https://evil.example/x.git']]))
  })
})
