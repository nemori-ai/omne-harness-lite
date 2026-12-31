import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assetPartBytes,
  defaultAnswer,
  startFakeService,
  tenantText,
  type Answer,
  type FakeService,
  type Seen,
} from './support/fake-service.ts'
import { runInProcess } from './support/in-process.ts'

let root: string
let service: FakeService | undefined
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-ext-')))
})
afterEach(async () => {
  await service?.close()
  service = undefined
  rmSync(root, { recursive: true, force: true })
})

const cli = (...argv: readonly string[]) =>
  runInProcess(argv, { omneHome: join(root, 'state'), homeDirectory: join(root, 'home') })

async function loggedIn(answer: (seen: Seen) => Answer | undefined) {
  const started = await startFakeService(seen => answer(seen) ?? defaultAnswer(seen))
  service = started
  const args = ['login', '--login-identifier', 'alice', '--server', started.origin]
  expect((await cli(...args)).code).toBe(0)
  return {
    sent: (operation: string) =>
      started.seen.filter(seen => seen.operation === operation).map(seen => seen.body),
  }
}

const said =
  (operation: string, text: string, outcome = 'succeeded') =>
  (seen: Seen): Answer | undefined =>
    seen.operation === operation ? { outcome, body: { text } } : undefined

describe('omne ext asks', () => {
  it.each([
    [
      ['find', 'send', 'button', '--side', 'client', '--limit', '3'],
      'find',
      { query: 'send button', side: 'client', limit: 3 },
    ],
    [['tree', '--under', 'shell', '--depth', '2'], 'tree', { under: 'shell', depth: 2 }],
    [['show', 'tool.entry-sources'], 'show', { name: 'tool.entry-sources' }],
    [['show', 'exemplar:notes-board'], 'show', { name: 'exemplar:notes-board' }],
    [['changes', '--since', 'ab12.3'], 'changes', { since: 'ab12.3' }],
  ] as const)('%j is a question about the points', async (args, command, params) => {
    const { sent } = await loggedIn(said('ask-points', 'done OmneExtensionPoints x\nthe words'))
    const done = await cli('ext', ...args)
    expect([done.code, done.stdout, done.stderr]).toEqual([0, 'the words\n', ''])
    expect(sent('ask-points')).toEqual([{ tenant: tenantText, command, params }])
  })

  it('a login a person gave and that is no longer taken is said to be so, not to ask for what is the person’s', async () => {
    await loggedIn(seen =>
      seen.operation === 'ask-points' ? { outcome: 'denied', body: {} } : undefined,
    )
    const into = join(root, 'given')
    expect((await cli('delegate-login', '--name', 'Codex', '--into', into)).code).toBe(0)
    const theirs = await cli('ext', 'find', 'page', '--home', into)
    expect(theirs.code).toBe(3)
    expect(theirs.stderr).toContain('this login was given to Codex')
    expect(theirs.stderr).toContain('ended by the person or ran out')
    expect(theirs.stderr).not.toContain('takes the login of the person')
  })

  it.each([
    [['categories'], 'categories', {}],
    [['help', 'skill'], 'help', { name: 'publish', category: 'skill' }],
    [['show', 'category:skill'], 'help', { name: 'publish', category: 'skill' }],
    [['show', 'plugin:notes'], 'show', { category: 'plugin', name: 'notes' }],
    [['list', 'plugin'], 'list', { category: 'plugin' }],
    [['list', '--available', '--key', '.drawio'], 'list', { available: true, key: '.drawio' }],
    [['result', 'op-1'], 'result', { id: 'op-1' }],
    [
      ['impact', 'plugin:notes', '--change', 'disable'],
      'impact',
      { category: 'plugin', name: 'notes', change: 'disable' },
    ],
  ] as const)('%j is a question about the extensions', async (args, command, params) => {
    const { sent } = await loggedIn(said('ask-extensions', 'the words'))
    expect((await cli('ext', ...args)).code).toBe(0)
    expect(sent('ask-extensions')).toEqual([{ tenant: tenantText, command, params }])
  })

  it('a refusal goes to the error stream in its words, with exit code 3', async () => {
    await loggedIn(
      said('ask-points', 'no such point; OmneExtensionPoints tree lists every name', 'invalid'),
    )
    const done = await cli('ext', 'show', 'tool.toolz')
    expect([done.code, done.stdout]).toEqual([3, ''])
    expect(done.stderr).toBe('no such point; omne ext tree lists every name\n')
  })

  it('with no command, and with help alone, it tells how to go about it and asks nothing', async () => {
    const alone = await cli('ext')
    const help = await cli('ext', 'help')
    expect(alone.code).toBe(0)
    expect(help.stdout).toBe(alone.stdout)
    expect(alone.stdout).toContain('omne ext find <words>')
    const wrong = await cli('ext', 'look')
    expect(wrong.code).toBe(2)
    expect(wrong.stderr).toContain('omne ext find <words>')
  })

  it.each([
    [['show']],
    [['find']],
    [['export', 'plugin:notes']],
    [['impact', 'notes']],
    [['tree', 'shell']],
    [['show', 'a', 'b']],
    [['clear-data', 'plugin:notes']],
  ])('%j is a usage error that sends nothing', async args => {
    const { sent } = await loggedIn(() => undefined)
    expect((await cli('ext', ...args)).code).toBe(2)
    for (const operation of ['ask-points', 'ask-extensions', 'read-package', 'clear-data'])
      expect(sent(operation)).toEqual([])
  })
})

const FILES: Readonly<Record<string, string>> = {
  'plugin.json': '{"name":"notes"}',
  'a/b.js': 'long',
}
const base64 = (text: string) => Buffer.from(text).toString('base64')

function held(files: Readonly<Record<string, string>>) {
  return (seen: Seen): Answer | undefined => {
    if (seen.operation !== 'read-package') return undefined
    const { path, offset = 0 } = seen.body as { path?: string; offset?: number }
    if (path === undefined)
      return {
        outcome: 'succeeded',
        body: {
          kind: 'files',
          version: 'v1',
          entries: Object.entries(files).map(([at, text]) => ({
            path: at,
            bytes: text.length,
            digest: 'd',
          })),
        },
      }
    const text = files[path] ?? ''
    const next = offset + 3 < text.length ? offset + 3 : null
    return {
      outcome: 'succeeded',
      body: { kind: 'part', part: base64(text.slice(offset, offset + 3)), next },
    }
  }
}

it('--help after any command is the guide, and nothing is asked of a server', async () => {
  for (const command of ['impact', 'show', 'add'])
    expect(await cli('ext', command, '--help')).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('omne ext impact <category>:<name>'),
    })
})

describe('omne ext export and read', () => {
  it('writes every file whole into a directory that was not there, and says what to do next', async () => {
    await loggedIn(held(FILES))
    const dir = join(root, 'copy')
    const done = await cli('ext', 'export', 'plugin:notes', '--dir', dir)
    expect(done.code, done.stderr).toBe(0)
    for (const [path, text] of Object.entries(FILES))
      expect(readFileSync(join(dir, path), 'utf8')).toBe(text)
    expect(done.stdout).toContain(`omne ext impact plugin:<name> --dir ${dir}`)
  })

  it('touches no directory that holds something, and writes nothing outside it', async () => {
    const dir = join(root, 'mine')
    mkdirSync(dir)
    writeFileSync(join(dir, 'work.txt'), 'mine')
    await loggedIn(held({ '../out.js': 'x' }))
    expect((await cli('ext', 'export', 'plugin:notes', '--dir', dir)).code).toBe(1)
    expect(readFileSync(join(dir, 'work.txt'), 'utf8')).toBe('mine')
    const other = join(root, 'other')
    expect((await cli('ext', 'export', 'plugin:notes', '--dir', other)).code).toBe(1)
    expect([existsSync(other), existsSync(join(root, 'out.js'))]).toEqual([false, false])
  })

  it('read lists the files, and gives one in the words of this command line', async () => {
    await loggedIn(held({ 'SKILL.md': 'Call OmneExtensionPoints find first.' }))
    expect((await cli('ext', 'read', 'skill:extending')).stdout).toBe('SKILL.md\n')
    expect((await cli('ext', 'read', 'skill:extending', 'SKILL.md')).stdout).toBe(
      'Call omne ext find first.',
    )
  })
})

describe('omne ext impact and publish of a directory', () => {
  const upload = (seen: Seen): Answer | undefined => {
    if (seen.operation === 'begin-asset-upload')
      return { outcome: 'succeeded', body: { partBytes: assetPartBytes, received: [] } }
    if (seen.operation !== 'append-asset-upload') return undefined
    const { offset, bytes } = seen.body as { offset: number; bytes: string }
    return {
      outcome: 'succeeded',
      body: { received: offset + Buffer.from(bytes, 'base64').length },
    }
  }
  function directory(): string {
    const dir = join(root, 'notes')
    mkdirSync(dir)
    writeFileSync(join(dir, 'plugin.json'), FILES['plugin.json'] ?? '')
    return dir
  }

  it.each([
    ['  + a point   → in effect', 0],
    ['  ! a point   → label: nothing; this place takes text', 3],
  ])('asks about the files it sent and commits none: %s exits %i', async (line, code) => {
    const { sent } = await loggedIn(
      seen => upload(seen) ?? said('ask-extensions', `plugin notes:\n${line}`)(seen),
    )
    const done = await cli('ext', 'impact', 'plugin:notes', '--dir', directory())
    expect([done.code, done.stdout]).toEqual([code, `plugin notes:\n${line}\n`])
    const [begun] = sent('begin-asset-upload') as { operation: string }[]
    expect(sent('ask-extensions')).toEqual([
      {
        tenant: tenantText,
        command: 'impact',
        params: { category: 'plugin', name: 'notes', dir: 'notes' },
        upload: begun?.operation,
      },
    ])
    expect(sent('commit-asset-upload')).toEqual([])
    expect(sent('discard-asset-upload')).toEqual([{ tenant: tenantText, upload: begun?.operation }])
  })

  /** A repository with one plugin under `plugin/`, and its commit. */
  function repository(): Readonly<{ address: string; commit: string }> {
    const at = join(root, 'theirs')
    mkdirSync(join(at, 'plugin'), { recursive: true })
    writeFileSync(join(at, 'plugin/plugin.json'), FILES['plugin.json'] ?? '')
    const git = (...args: readonly string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: at,
        encoding: 'utf8',
      }).trim()
    git('init', '--quiet')
    git('add', '-A')
    git('commit', '--quiet', '-m', 'one')
    return { address: `file://${at}`, commit: git('rev-parse', 'HEAD') }
  }

  it.each([
    ['  + a point   → in effect', 0],
    ['  ! a point   → wrong', 3],
  ])(
    'add takes one commit, asks first, and commits only what is not wrong: %s',
    async (line, code) => {
      const { sent } = await loggedIn(
        seen => upload(seen) ?? said('ask-extensions', `plugin notes:\n${line}`)(seen),
      )
      const { address, commit } = repository()
      const lost = await cli('ext', 'add', `${address}#${commit}`)
      expect([lost.code, lost.stderr]).toEqual([
        1,
        expect.stringContaining('It has some in: plugin.'),
      ])
      expect(sent('begin-asset-upload')).toEqual([])

      const done = await cli('ext', 'add', `${address}#${commit}`, '--path', 'plugin')
      expect(done.code).toBe(code)
      const [begun] = sent('begin-asset-upload') as { operation: string; name: string }[]
      expect(begun?.name).toBe('notes')
      const own = { tenant: tenantText, upload: begun?.operation }
      const takenFrom = `${address}#${commit} plugin`
      expect(sent('commit-asset-upload')).toEqual(code === 0 ? [{ ...own, takenFrom }] : [])
      expect(sent('discard-asset-upload')).toEqual(code === 0 ? [] : [own])
    },
  )

  it.each([
    [{ outcome: 'conflict', body: {} }, true],
    [{ outcome: 'unknown', body: {} }, false],
  ])(
    'add gives back what was not published, and keeps what nobody can tell: %j',
    async (committed, back) => {
      const { sent } = await loggedIn(seen =>
        seen.operation === 'commit-asset-upload'
          ? committed
          : (upload(seen) ?? said('ask-extensions', '  + a point   → in effect')(seen)),
      )
      const { address, commit } = repository()
      const done = await cli('ext', 'add', `${address}#${commit}`, '--path', 'plugin')
      expect(done.code).not.toBe(0)
      expect(sent('commit-asset-upload')).toHaveLength(1)
      expect(sent('discard-asset-upload')).toHaveLength(back ? 1 : 0)
    },
  )

  it('add refuses a branch and a way out of the repository, with nothing sent', async () => {
    const { sent } = await loggedIn(seen => upload(seen))
    const { address, commit } = repository()
    expect((await cli('ext', 'add', `${address}#main`)).code).toBe(2)
    expect(
      (await cli('ext', 'add', `${address}#${commit}`, '--path', '../theirs/plugin')).code,
    ).toBe(1)
    expect((await cli('ext', 'add', `${address}#${commit}`, '--as', 'notes')).code).toBe(2)
    expect(sent('begin-asset-upload')).toEqual([])
  })

  it.each([
    [{ outcome: 'succeeded', body: { version: 'v', references: [] } }, 0, '+ it would be taken'],
    [
      { outcome: 'invalid', body: { reason: 'auth-unknown' } },
      3,
      '! it would be refused: auth-unknown',
    ],
  ])('impact of a body asks its rules and writes nothing: %j', async (judged, code, line) => {
    const { sent } = await loggedIn(seen => (seen.operation === 'check-asset' ? judged : undefined))
    const done = await cli('ext', 'impact', 'mcp:docs', '--data', '{"auth":"magic"}')
    expect([done.code, done.stdout]).toEqual([code, `mcp docs, publish:\n  ${line}\n`])
    expect(sent('check-asset')).toEqual([
      {
        tenant: tenantText,
        category: 'mcp',
        name: 'docs',
        content: { kind: 'data', body: { auth: 'magic' } },
      },
    ])
  })

  it('a directory for a kind made from a body is told how to give it', async () => {
    await loggedIn(seen =>
      seen.operation === 'begin-asset-upload'
        ? { outcome: 'invalid', body: { reason: 'not-a-directory-category' } }
        : undefined,
    )
    const done = await cli('ext', 'impact', 'mcp:docs', '--dir', directory())
    expect([done.code, done.stderr]).toEqual([
      2,
      'omne ext impact: a mcp is made from a body, not from a directory: give it with --data <JSON|@file>\n',
    ])
  })

  it('publish is the create of omne asset: the same requests, committed', async () => {
    const { sent } = await loggedIn(seen => upload(seen))
    const done = await cli('ext', 'publish', 'plugin:notes', '--dir', directory())
    expect([done.code, done.stderr]).toEqual([0, ''])
    expect(sent('begin-asset-upload')).toHaveLength(1)
    expect(sent('commit-asset-upload')).toHaveLength(1)
  })

  it('a refused publish says where to read what is wrong', async () => {
    const reason = { outcome: 'invalid', body: { reason: 'declaration-refused: over-limit' } }
    await loggedIn(seen => (seen.operation === 'commit-asset-upload' ? reason : upload(seen)))
    const done = await cli('ext', 'publish', 'plugin:notes', '--dir', directory())
    expect(done.code).toBe(3)
    expect(done.stderr).toContain('omne ext impact')
  })

  it('a body given for a kind made from a directory is told so', async () => {
    const reason = { outcome: 'invalid', body: { reason: 'a-directory-category' } }
    await loggedIn(seen => (seen.operation === 'check-asset' ? reason : undefined))
    const done = await cli('ext', 'impact', 'AgentDefinition:reviewer', '--data', '{}')
    expect([done.code, done.stderr]).toEqual([2, expect.stringContaining('--dir <directory>')])
  })
})
