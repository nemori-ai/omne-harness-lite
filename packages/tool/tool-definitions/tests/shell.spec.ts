import type { FilesScope } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'
import { createShellAuthor } from '@omne-harness/tool-definitions'
import { deriveDefinition, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { shellFixture } from './fixtures/shell.ts'
import { failureOf, run, runForProgram, value } from './run-author.ts'
import { tree } from '../src/protocol.ts'

it('declares all Shell commands and explains platform, background and terminal semantics', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const definition = deriveDefinition(
    {
      asset: {
        name: 'Shell',
        adoption: { owner: 'test', name: 'Shell', revision: '1', digest: 'sha256:shell' },
      },
      requiredCapabilities: [],
    },
    author.facts,
  )
  expect(judgeToolDefinition(definition)).toHaveProperty('ok')
  if (author.facts.implements.kind !== 'commands') throw new Error('commands')
  expect(author.facts.implements.commands.map(item => item.name).sort()).toEqual([
    'close_session',
    'create_session',
    'execute',
    'help',
    'info',
  ])
  expect(author.facts.implements.commands.every(item => item.parameters.kind === 'declared')).toBe(
    true,
  )
  expect(author.facts.backgroundAllowed).toBe(true)
  expect(
    author.facts.implements.commands.flatMap(item =>
      item.background === undefined ? [] : [[item.name, item.background]],
    ),
  ).toEqual([['execute', { unless: ['terminal'] }]])
  const help = await run(author, 'help', { name: 'execute' }, fixture.environment)
  expect(help).toContain(
    'Usage: Shell {"command": "execute", "intent": "<one line: why you make this call>", "params": {script, terminal?',
  )
  expect(help).toContain('JSON Schema')
  expect(help).toContain('run_in_background')
  expect(help).not.toContain('unsupported')
  const info = await run(author, 'info', {}, fixture.environment)
  expect(info).toContain('fixtureOS')
  expect(info).toContain('shell=["/explicit-shell","-c"] cwd="/initial"')
  expect(info).toContain('background=execute unless=["terminal"]')
})

it('sends the model to its tool for files in what every request carries, not only in help it has to ask for', () => {
  const { description } = value(createShellAuthor(shellFixture().config)).facts
  expect(description).toMatch(/When a tool for files is among yours, .*not with cat, sed/u)
  expect(description).toMatch(/One step over many files at once, .* are for commands\./u)
})

it('states the four lifetime rules in help, one phrase per rule', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const help = await run(author, 'help', {}, fixture.environment)
  expect(help).toContain('a process left running in the background by a one-shot command')
  expect(help).toContain('stays running after the call returns as a retained process')
  expect(help).toContain('info lists retained processes')
  expect(help).toContain(
    'until it exits, is stopped explicitly, or the execution environment closes its retention scope',
  )
  expect(help).toContain('is stopped when it cannot be retained; the residue line gives the reason')
  expect(help).toContain('run_in_background=true runs a one-shot execute in the background')
  expect(help).toContain('a terminal execution cannot run in the background')
  expect(help).toContain(
    'a one-shot command waits until the main process exits and output is quiet',
  )
  expect(help).not.toContain('unsupported')
  expect(help).toContain('background tasks in a terminal live as long as the terminal')
  expect(help).toContain('close_session stops every process in the terminal')
  expect(help).toContain('systemd-run --user')
  expect(help).toContain('an external effect of the command itself')
  expect(help).not.toContain('session ends')
})

it('routes one-shot commands using explicit construction and per-call cwd/env', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  expect(
    await run(
      author,
      'execute',
      { script: 'echo hi', cwd: '/override', env: { A: 'override' }, stdin: '中' },
      fixture.environment,
    ),
  ).toContain('one-shot output')
  expect(fixture.starts).toEqual([
    {
      executable: '/explicit-shell',
      args: ['-c', 'echo hi'],
      cwd: '/override',
      env: { A: 'override', BASE: 'yes' },
      stdin: new TextEncoder().encode('中'),
      outputMode: 'separate',
    },
  ])
  expect(fixture.executions).toHaveLength(0)
})

it('starts a command and a new terminal in the working directory of the call, not of the construction', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const inBlog = { ...fixture.environment, directory: '/srv/blog' }
  const inShop = { ...fixture.environment, directory: '/srv/shop' }
  await run(author, 'execute', { script: 'pwd' }, inBlog)
  await run(author, 'execute', { script: 'pwd' }, inShop)
  await run(author, 'execute', { script: 'pwd', cwd: '/elsewhere' }, inShop)
  expect(fixture.starts.map(start => start.cwd)).toEqual(['/srv/blog', '/srv/shop', '/elsewhere'])
  await run(author, 'create_session', {}, inBlog)
  await run(author, 'create_session', { cwd: '/elsewhere' }, inBlog)
  expect(fixture.creates.map(create => create.cwd)).toEqual(['/srv/blog', '/elsewhere'])
  expect(await run(author, 'info', {}, inShop)).toContain(' cwd="/srv/shop"\n')
  expect(
    createShellAuthor({
      ...fixture.config,
      entries: [
        ...(fixture.config as { entries: readonly unknown[] }).entries,
        { key: 'cwd', value: { kind: 'string', value: '/initial' } },
      ],
    } as never),
  ).toEqual({
    failure: { field: 'construction', reason: 'cwd: there is no such field here; leave it out' },
  })
})

it('refuses arguments before the script that are not a list of words', () => {
  const { config } = shellFixture()
  const { entries } = config as { entries: readonly { key: string; value: unknown }[] }
  for (const [prefix, reason] of [
    [{ kind: 'string', value: '-c' }, 'argsPrefix: it takes a list'],
    [
      {
        kind: 'array',
        items: [
          { kind: 'string', value: '-c' },
          { kind: 'number', lexeme: '1' },
        ],
      },
      'argsPrefix[1]: it takes text in quotes',
    ],
  ])
    expect(
      createShellAuthor({
        kind: 'object',
        entries: entries.map(entry =>
          entry.key === 'argsPrefix' ? { key: entry.key, value: prefix } : entry,
        ),
      } as never),
    ).toEqual({ failure: { field: 'construction', reason } })
})

it('starts nothing for a call that has no working directory unless the call names one', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const { directory: _directory, ...bare } = fixture.environment
  for (const [command, params] of [
    ['execute', { script: 'pwd' }],
    ['create_session', {}],
  ] as const)
    expect(await run(author, command, params, bare)).toBe(
      `${command} did not run: one thing to correct. cwd: it is missing; this call has no working directory, so cwd must name the one to start in.`,
    )
  expect([fixture.starts, fixture.creates]).toEqual([[], []])
  expect(await run(author, 'info', {}, bare)).toContain(' cwd=null\n')
  await run(author, 'execute', { script: 'pwd', cwd: '/given' }, bare)
  expect(fixture.starts.map(start => start.cwd)).toEqual(['/given'])
  const told = { ...bare, noDirectory: 'shop, the main workspace, is offline' }
  const why = 'this call has no working directory (shop, the main workspace, is offline)'
  const missing = `cwd: it is missing; ${why}, so cwd must name the one to start in.`
  expect(await run(author, 'execute', { script: 'rm -r build' }, told)).toContain(missing)
  expect(await run(author, 'create_session', {}, told)).toContain(missing)
  expect(await run(author, 'execute', { script: 'pwd', cwd: 'src' }, told)).toBe(
    `execute did not run: one thing to correct. cwd: it takes an absolute path, because ${why}; you gave "src".`,
  )
  expect(fixture.starts.length + fixture.creates.length).toBe(1)
  // A terminal already has a directory of its own: the call needs none.
  const made = await run(author, 'create_session', { cwd: '/given' }, bare)
  const terminal = JSON.parse(made.slice(made.indexOf('terminal=') + 9).split('\n')[0]!)
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, bare)).toContain('/given')
})

it('creates a terminal with the merged environment and the geometry the call names, whole or not at all', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const sized = { env: { A: 'override' }, columns: 100, rows: 30 }
  await run(author, 'create_session', sized, fixture.environment)
  expect(fixture.creates.at(-1)).toMatchObject({
    env: { A: 'override', BASE: 'yes' },
    geometry: { columns: 100, rows: 30 },
  })
  await run(author, 'create_session', {}, fixture.environment)
  expect(fixture.creates.at(-1)).toMatchObject({ env: { A: 'base', BASE: 'yes' } })
  expect(fixture.creates.at(-1)).not.toHaveProperty('geometry')
  expect(await run(author, 'create_session', { rows: 30 }, fixture.environment)).toBe(
    'create_session did not run: one thing to correct. columns: it is missing; columns and rows go together.',
  )
  expect(fixture.creates).toHaveLength(2)
})

it('retains terminal cwd through the fixture and never falls back for invalid or closed references', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const terminal = { id: 'session', generation: '1' }
  expect(await run(author, 'create_session', {}, fixture.environment)).toContain('"id":"session"')
  expect(fixture.creates[0]).toMatchObject({ retain: 'scope' })
  await run(author, 'execute', { terminal, script: 'cd /next' }, fixture.environment)
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, fixture.environment)).toContain(
    '/next',
  )
  expect(await run(author, 'info', {}, fixture.environment)).toContain(
    '\nterminal={"id":"session","generation":"1"} state=idle observed_cwd="/next"',
  )
  await run(
    author,
    'execute',
    { terminal, script: 'pwd', cwd: '/temporary', env: { A: 'one' } },
    fixture.environment,
  )
  expect(fixture.executions.at(-1)).toMatchObject({ cwd: '/temporary', env: { A: 'one' } })
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, fixture.environment)).toContain(
    '/next',
  )
  expect(await run(author, 'close_session', { terminal }, fixture.environment)).toContain(
    'confirmed',
  )
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, fixture.environment)).toBe(
    'execute did not run: terminal "session" is not open in this session, or has ended. Sending it again will not help. Instead: Shell info lists the open terminals, and Shell create_session opens one.',
  )
  expect(
    await run(
      author,
      'execute',
      { terminal: { id: 'missing', generation: '1' }, script: 'pwd' },
      fixture.environment,
    ),
  ).toBe(
    'execute did not run: terminal "missing" is not open in this session, or has ended. Sending it again will not help. Instead: Shell info lists the open terminals, and Shell create_session opens one.',
  )
  expect(fixture.starts).toHaveLength(0)
  expect(fixture.attachments.length).toBeGreaterThan(0)
})

it('refuses a missing or denied attachment before execute and never creates a replacement', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const terminal = { id: 'session', generation: '1' }
  const unavailable = {
    ...fixture.environment,
    terminal: {
      create: fixture.environment.terminal.create,
      execute: fixture.environment.terminal.execute,
      close: fixture.environment.terminal.close,
      list: fixture.environment.terminal.list,
      isLost: fixture.environment.terminal.isLost,
    },
  }
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, unavailable)).toBe(
    'execute did not run: terminals that last from call to call are not offered here. Sending it again will not help. Instead: Shell execute without terminal runs one command.',
  )
  const denied = {
    ...fixture.environment,
    terminal: {
      ...fixture.environment.terminal,
      retention: {
        attach: async () =>
          ({ kind: 'rejected', requestId: 'denied', reason: 'notAuthorized' }) as const,
        detach: async () =>
          ({ kind: 'rejected', requestId: 'denied', reason: 'notAuthorized' }) as const,
      },
    },
  }
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, denied)).toBe(
    'execute did not run: this session may not use terminal "session". Nothing in this call changes that: take another way, or tell the person.',
  )
  expect(fixture.executions).toHaveLength(0)
  expect(fixture.starts).toHaveLength(0)
  expect(fixture.creates).toHaveLength(0)
  expect(await run(author, 'create_session', {}, unavailable)).toBe(
    'create_session did not run: terminals that last from call to call are not offered here. Sending it again will not help. Instead: Shell execute without terminal runs one command.',
  )
  expect(await run(author, 'close_session', { terminal }, unavailable)).toBe(
    'close_session did not run: terminals that last from call to call are not offered here. Sending it again will not help. Instead: Shell execute without terminal runs one command.',
  )
  expect(fixture.creates).toHaveLength(0)
  expect(fixture.executions).toHaveLength(0)
  expect(fixture.starts).toHaveLength(0)
})

it('runs a background script as given, since admission decided the relation, and drains split UTF-8 with a complete byte bound', async () => {
  const fixture = shellFixture('首' + '中文'.repeat(500) + '尾')
  const author = value(createShellAuthor(fixture.smallConfig))
  expect(
    await run(author, 'execute', { script: 'print', run_in_background: true }, fixture.environment),
  ).toContain('尾')
  expect(fixture.starts).toHaveLength(1)
  const result = await run(author, 'execute', { script: 'print' }, fixture.environment)
  expect(new TextEncoder().encode(result).byteLength).toBeLessThanOrEqual(512)
  expect(result).toContain('首')
  expect(result).toContain('尾')
  expect(result).toContain(' are not shown here]')
  expect(result).not.toContain('�')
  expect(fixture.drained()).toBe(true)
})

it('checks a start against the files of the call before it starts, and names the path it stops at', async () => {
  const fixture = shellFixture()
  const sh = value(
    createShellAuthor(
      tree({
        resultMaxBytes: 32768,
        executable: '/bin/sh',
        argsPrefix: ['-c'],
        env: { HOME: '/home/a' },
      }),
    ),
  )
  const scope = { read: '/srv/blog', write: '/srv/blog' }
  const env = { ...fixture.environment, directory: '/srv/blog', scope }
  const refusal = (path: string, effect: 'read' | 'write', command = 'execute') =>
    `${command} did not run: ${JSON.stringify(path)}, which this call names, is outside the files of this session, which may ${effect} only under "/srv/blog". Use a path there, or ask the person to change the setting for files outside the workspace.`
  expect(await run(sh, 'execute', { script: 'cat /etc/hosts' }, env)).toBe(
    refusal('/etc/hosts', 'read'),
  )
  expect(await run(sh, 'execute', { script: 'echo x > ~/out' }, env)).toBe(
    refusal('/home/a/out', 'write'),
  )
  expect(await run(sh, 'execute', { script: 'pwd', cwd: '/tmp' }, env)).toBe(
    refusal('/tmp', 'write'),
  )
  expect(await run(sh, 'create_session', { cwd: '/tmp' }, env)).toBe(
    refusal('/tmp', 'write', 'create_session'),
  )
  expect([fixture.starts, fixture.creates]).toEqual([[], []])
  // A segment of a retained terminal is checked the same way before it runs.
  const made = await run(sh, 'create_session', {}, env)
  const terminal = JSON.parse(made.slice(made.indexOf('terminal=') + 9).split('\n')[0]!)
  expect(await run(sh, 'execute', { terminal, script: 'cat /etc/hosts' }, env)).toBe(
    refusal('/etc/hosts', 'read'),
  )
  expect(fixture.executions).toEqual([])
  // Inside the scope, with reads not limited, or with no scope at all, it starts.
  await run(sh, 'execute', { script: 'cat README.md' }, env)
  await run(sh, 'execute', { script: 'cat /etc/hosts' }, { ...env, scope: { write: '/srv/blog' } })
  await run(
    sh,
    'execute',
    { script: 'cat /etc/hosts' },
    { ...fixture.environment, directory: '/srv/blog' },
  )
  expect(fixture.starts).toHaveLength(3)
  // A program not of the POSIX family is checked only for where it starts.
  const other = value(createShellAuthor(fixture.config))
  await run(other, 'execute', { script: 'cat /etc/hosts' }, env)
  expect(fixture.starts).toHaveLength(4)
  expect(await run(other, 'execute', { script: 'pwd', cwd: '/tmp' }, env)).toBe(
    refusal('/tmp', 'write'),
  )
})

async function openedIn(fixture: ReturnType<typeof shellFixture>, cwd: string) {
  const author = value(createShellAuthor(fixture.config))
  const made = await run(author, 'create_session', { cwd }, fixture.environment)
  const terminal = JSON.parse(made.slice(made.indexOf('terminal=') + 9).split('\n')[0]!) as object
  const darwin = { ...fixture.environment.facts, os: 'darwin' }
  return { author, terminal, environment: { ...fixture.environment, facts: darwin } }
}

it('checks the paths of a script sent to a terminal while the call itself has no working directory, from where the terminal stands', async () => {
  const fixture = shellFixture()
  const { author, terminal, environment } = await openedIn(fixture, '/srv/blog')
  const { directory: _directory, ...bare } = environment
  const env = {
    ...bare,
    noDirectory: 'shop, the main workspace, is offline',
    scope: { read: '/srv/blog', write: '/srv/blog' },
  }
  const into = (script: string) => run(author, 'execute', { terminal, script }, env)
  expect(await into('echo x > /srv/shop/a')).toContain(
    '"/srv/shop/a", which this call names, is outside the files of this session',
  )
  expect(await into('cat ../shop/a')).toContain('"/srv/shop/a", which this call names,')
  expect(fixture.executions).toEqual([])
  await into('cd /srv/blog/src')
  expect(await into('cat ../a')).not.toContain('did not run')
  expect(fixture.executions).toHaveLength(2)
})

it('sends a script to a terminal opened where the call may write, though the call itself starts and the terminal stands where it may only read', async () => {
  const fixture = shellFixture()
  const { author, terminal, environment } = await openedIn(fixture, '/srv/blog')
  const env = {
    ...environment,
    directory: '/srv/ref',
    scope: { except: { write: [{ root: '/srv/ref', below: 'deepest' }] } },
  } as const
  const into = (script: string) => run(author, 'execute', { terminal, script }, env)
  await into('cd /srv/ref')
  await into('cat a')
  expect(await into('echo x > a')).toContain(
    '"/srv/ref/a", which this call names, is in "/srv/ref"',
  )
  expect(fixture.executions.map(({ script }) => script)).toEqual(['cd /srv/ref', 'cat a'])
})

it('sends nothing to a terminal opened where the call may not write any more, says which it is, and closes it all the same', async () => {
  const fixture = shellFixture()
  const { author, terminal, environment } = await openedIn(fixture, '/srv/blog')
  const into = (scope: FilesScope) =>
    run(author, 'execute', { terminal, script: 'pwd' }, { ...environment, scope })
  const out = (why?: string): FilesScope => ({
    except: {
      write: [{ root: '/srv/blog', below: 'deepest', ...(why === undefined ? {} : { why }) }],
    },
  })
  const opened = 'execute did not run: terminal "session", opened in "/srv/blog",'
  const another =
    'No command is sent to it: Shell create_session opens another where this session may work.'
  expect(await into(out())).toBe(
    `${opened} is in "/srv/blog": this workspace is attached to this session for reference only. ${another} Read it, and change nothing in it.`,
  )
  expect(await into(out('it is not open to this session any more'))).toBe(
    `${opened} is in "/srv/blog": it is not open to this session any more. ${another}`,
  )
  expect(await into({ write: '/srv/shop' })).toContain(
    `${opened} is outside the files of this session, which may write only under "/srv/shop". ${another}`,
  )
  fixture.lost.add('session')
  const lost =
    'execute did not run: terminal "session" was opened in "/srv/blog", in a workspace that is not attached to this session any more or is not open to it now. Sending it again will not help. Instead: Shell create_session opens another where this session may work.'
  expect(await into({ write: '/srv' })).toBe(lost)
  expect(await into({ write: '/srv/shop' })).toBe(lost)
  expect(await run(author, 'execute', { terminal, script: 'pwd' }, environment)).toBe(lost)
  expect(fixture.executions).toEqual([])
  expect(await run(author, 'close_session', { terminal }, environment)).toContain('confirmed')
})

it('starts nothing in a workspace attached for reference only, and says where to change its files instead', async () => {
  const fixture = shellFixture()
  const { config } = fixture
  const author = value(createShellAuthor(config))
  const ref = { root: '/srv/ref', below: 'deepest' } as const
  const source = { root: '/srv/src', below: 'all', instead: '/srv/copy' } as const
  const env = {
    ...fixture.environment,
    directory: '/srv/ref',
    scope: { except: { write: [ref, source] } },
  }
  const only =
    'this workspace is attached to this session for reference only. No command starts there: give a cwd outside it. Read it, and change nothing in it.'
  expect(await run(author, 'execute', { script: 'pwd' }, env)).toBe(
    `execute did not run: "/srv/ref", which this call names, is in "/srv/ref": ${only}`,
  )
  expect(await run(author, 'create_session', {}, env)).toContain(only)
  expect(await run(author, 'execute', { script: 'pwd', cwd: '/srv/src/lib' }, env)).toBe(
    'execute did not run: "/srv/src/lib", which this call names, is in "/srv/src": this is the source your copy was made from. No command starts there: give a cwd outside it. In your copy it is "/srv/copy/lib": change it there.',
  )
  expect([fixture.starts, fixture.creates]).toEqual([[], []])
  await run(author, 'execute', { script: 'pwd', cwd: '/srv' }, env)
  expect(fixture.starts).toHaveLength(1)
})

it('judges a segment of a retained terminal by the system of its host, not by the one-shot program', async () => {
  const fixture = shellFixture()
  const author = value(createShellAuthor(fixture.config))
  const scope = { read: '/srv/blog', write: '/srv/blog' }
  const onDarwin = {
    ...fixture.environment,
    directory: '/srv/blog',
    scope,
    facts: { ...fixture.environment.facts, os: 'darwin' },
  }
  const made = await run(author, 'create_session', {}, onDarwin)
  const terminal = JSON.parse(made.slice(made.indexOf('terminal=') + 9).split('\n')[0]!)
  expect(await run(author, 'execute', { terminal, script: 'cat /etc/hosts' }, onDarwin)).toBe(
    'execute did not run: "/etc/hosts", which this call names, is outside the files of this session, which may read only under "/srv/blog". Use a path there, or ask the person to change the setting for files outside the workspace.',
  )
  const onWindows = { ...onDarwin, facts: { ...onDarwin.facts, os: 'windows' } }
  await run(author, 'execute', { terminal, script: 'cat /etc/hosts' }, onWindows)
  expect(fixture.executions.map(execution => execution.script)).toEqual(['cat /etc/hosts'])
})

it('says of every command how it faces a program: only one-shot execute is open', () => {
  const author = value(createShellAuthor(shellFixture().config))
  if (author.facts.implements.kind !== 'commands') throw new Error('commands')
  expect(
    Object.fromEntries(author.facts.implements.commands.map(one => [one.name, one.program])),
  ).toEqual({
    create_session: { kind: 'closed' },
    execute: { kind: 'open', unless: ['terminal'] },
    close_session: { kind: 'closed' },
    info: { kind: 'closed' },
    help: { kind: 'closed' },
  })
})

it('gives a program the exit and both streams of a one-shot run, whole', async () => {
  const fixture = shellFixture('one-shot output')
  const author = value(createShellAuthor(fixture.config))
  const answered = await runForProgram(
    author,
    'execute',
    { script: 'echo hi' },
    fixture.environment,
  )
  expect(answered).toMatchObject({
    text: expect.stringContaining('one-shot output'),
    data: { exit_code: 0, signal: null, stdout: 'one-shot output', stderr: '' },
  })
})

it('gives a program no value when the output was not all kept, and none for a terminal', async () => {
  const large = shellFixture('x'.repeat(5000))
  const author = value(createShellAuthor(large.smallConfig))
  const yes = (environment: typeof large.environment) =>
    failureOf(() => runForProgram(author, 'execute', { script: 'yes' }, environment))
  expect(await yes(large.environment)).toEqual({
    kind: 'ungiven',
    why: 'the command ended, and wrote 5000 bytes, more than a program is given; have it write them to a file, and read the part you need',
    read: null,
  })
  const unkEnv = {
    ...large.environment,
    command: {
      ...large.environment.command,
      start: async () =>
        ({
          kind: 'done' as const,
          requestId: 'u',
          value: {
            process: { id: 'p', generation: '1' },
            outputMode: 'separate' as const,
            outputPolicy: {
              maxBufferedBytes: 100,
              maxChunkBytes: 10,
              overflow: 'discard' as const,
            },
            output: { async *[Symbol.asyncIterator]() {} },
            result: Promise.reject(new Error('lost')),
            stop: async () => 'unconfirmed' as const,
          },
        }) as const,
    },
  }
  expect(await yes(unkEnv)).toEqual({
    kind: 'reported',
    text: expect.stringContaining(
      'Shell execute: the command started, but how it ended is not known. Check what it did before you send it again. What it left:\nunknown process={"id":"p"',
    ),
  })
  const terminal = { id: 'terminal', generation: '1' }
  const inTerminal = { script: 'echo hi', terminal }
  expect(
    await failureOf(() => runForProgram(author, 'execute', inTerminal, large.environment)),
  ).toMatchObject({ kind: 'closed' })
})

it('transfers unused short-stream byte budget to the long stream across 240 randomized multi-byte dual-stream runs', async () => {
  const alphabet = ['x', 'y', '\n', '测', '试', 'λ', '🙂']
  let seed = 0x54e11003
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }
  const base = shellFixture()
  const distinct = new Set<string>()
  let waterFillWins = 0
  for (let trial = 0; trial < 240; trial += 1) {
    const maxBytes = 640 + (rand() % 600)
    const mode = trial % 3
    const outLen =
      mode === 0 ? 350 + (rand() % 300) : mode === 1 ? 4 + (rand() % 18) : 320 + (rand() % 200)
    const errLen =
      mode === 0 ? 3 + (rand() % 15) : mode === 1 ? 350 + (rand() % 300) : 320 + (rand() % 200)
    let outText = 'OUT_HEAD_'
    for (let i = 0; i < outLen; i += 1) outText += alphabet[rand() % alphabet.length]!
    outText += '_OUT_TAIL'
    let errText = 'ERR_HEAD_'
    for (let i = 0; i < errLen; i += 1) errText += alphabet[rand() % alphabet.length]!
    errText += '_ERR_TAIL'
    distinct.add(`${maxBytes}:${outText.length}:${errText.length}:${outText.slice(9, 25)}`)
    const outBytes = new TextEncoder().encode(outText)
    const errBytes = new TextEncoder().encode(errText)
    const author = value(
      createShellAuthor(
        tree({
          resultMaxBytes: maxBytes,
          executable: '/explicit-shell',
          argsPrefix: ['-c'],
          env: {},
        }),
      ),
    )
    const env = {
      ...base.environment,
      command: {
        ...base.environment.command,
        start: async () =>
          ({
            kind: 'done',
            requestId: 'wf',
            value: {
              process: { id: 'p', generation: '1' },
              outputMode: 'separate',
              outputPolicy: { maxBufferedBytes: 65536, maxChunkBytes: 4096, overflow: 'discard' },
              output: {
                async *[Symbol.asyncIterator]() {
                  yield { stream: 'stdout' as const, observedOffset: 0, data: outBytes }
                  yield { stream: 'stderr' as const, observedOffset: 0, data: errBytes }
                },
              },
              result: Promise.resolve({
                kind: 'completed' as const,
                exit: { kind: 'code' as const, code: 0 },
                durationMs: 1,
                output: {
                  mode: 'separate' as const,
                  stdout: { observedBytes: outBytes.byteLength, discardedBytes: 0 },
                  stderr: { observedBytes: errBytes.byteLength, discardedBytes: 0 },
                },
              }),
              stop: async () => 'unconfirmed' as const,
            },
          }) as const,
      },
    }
    const rendered = await run(author, 'execute', { script: 'dual' }, env)
    const totalBytes = new TextEncoder().encode(rendered).byteLength
    expect(totalBytes).toBeLessThanOrEqual(maxBytes)
    expect(rendered).not.toContain('�')
    if (mode === 0) {
      expect(rendered).toContain(errText)
      const stderrIdx = rendered.indexOf('\nstderr facility_gaps=')
      const stdoutIdx = rendered.indexOf('\nstdout facility_gaps=')
      const stdoutSectionBytes = new TextEncoder().encode(
        rendered.slice(stdoutIdx + 1, stderrIdx),
      ).byteLength
      const metadataBytes = new TextEncoder().encode(rendered.slice(0, stdoutIdx + 1)).byteLength
      const naiveHalf = Math.floor((maxBytes - metadataBytes) / 2)
      expect(stdoutSectionBytes).toBeGreaterThan(naiveHalf + 40)
      waterFillWins += 1
    } else if (mode === 2) {
      expect(rendered).toContain('OUT_HEAD_')
      expect(rendered).toContain('_OUT_TAIL')
      expect(rendered).toContain('\nstderr facility_gaps=')
      expect(rendered).toContain('ERR_HEAD_')
      expect(rendered).toContain('_ERR_TAIL')
    }
  }
  console.log(
    `[Shell water-filling property] distinct=${distinct.size} skewedVerified=${waterFillWins}`,
  )
  expect(distinct.size).toBeGreaterThanOrEqual(200)
  expect(waterFillWins).toBe(80)
})
