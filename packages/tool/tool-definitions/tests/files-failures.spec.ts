import type { FacilityReason, FilesScope } from '@omne-harness/execution-environment-contract'
import { describe, expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { asRead, filesConstruction, filesFixture } from './fixtures/files.ts'
import { run, value } from './run-author.ts'

const author = value(createFilesAuthor(filesConstruction()))
type Files = FilesAuthorEnvironment['files']
type Reply = FacilityReason | 'unknown'

/** The files of a working directory, with one request answered as given and every other as a machine does. */
function answering(
  operation: keyof Files,
  reply: Reply,
  over: Partial<FilesAuthorEnvironment> = {},
): FilesAuthorEnvironment {
  const { environment } = filesFixture({ '/w/a.txt': 'one\ntwo', '/w/b.txt': 'b' })
  const refused = async () =>
    reply === 'unknown'
      ? ({ kind: 'unknown', requestId: 'r' } as const)
      : ({ kind: 'rejected', requestId: 'r', reason: reply } as const)
  return {
    ...environment,
    directory: '/w',
    ...over,
    files: { ...environment.files, ...over.files, [operation]: refused },
  }
}
const folderAt = (path: string): Pick<Files, 'stat'> => ({
  stat: async request =>
    request.path === path
      ? {
          kind: 'done',
          requestId: 'r',
          value: {
            object: { token: 'd' },
            handle: { object: { token: 'd' }, generation: '1' },
            version: '1',
            type: 'directory',
            sizeBytes: 0,
            modifiedMs: 0,
          },
        }
      : { kind: 'rejected', requestId: 'r', reason: 'notFound' },
})
const linkAt = (path: string): Pick<Files, 'stat'> => ({
  stat: async request => {
    const seen = await folderAt(path).stat(request)
    return seen.kind === 'done' ? { ...seen, value: { ...seen.value, type: 'symlink' } } : seen
  },
})
const seeing = (files: Partial<Files>) =>
  ({ files: { ...filesFixture().environment.files, ...files } }) as Partial<FilesAuthorEnvironment>

const NO_HELP = 'Sending it again will not help.'
const FIND = 'Instead: list its folder with Files list, or look for the name with Files find.'
const BACK = 'Read it again with Files info, then decide.'

type Case = readonly [string, Record<string, unknown>, FilesAuthorEnvironment, string]
const cases: readonly Case[] = [
  [
    'read',
    { path: 'gone.txt' },
    answering('read', 'notFound'),
    `there is nothing at "gone.txt" (/w/gone.txt). ${NO_HELP} ${FIND}`,
  ],
  [
    'edit',
    { path: 'gone.txt', old_text: 'a', new_text: 'b' },
    answering('read', 'notFound'),
    `there is nothing at "gone.txt" (/w/gone.txt). ${NO_HELP} ${FIND}`,
  ],
  [
    'write',
    { path: '/x/new.txt', text: '' },
    answering('write', 'notFound'),
    `the folder that holds "/x/new.txt" does not exist. ${NO_HELP} Instead: send it with parents=true, which makes the folder first.`,
  ],
  [
    'copy',
    { path: 'a.txt', target: 'x/a.txt' },
    answering('copy', 'notFound'),
    'the folder that holds "x/a.txt" (/w/x/a.txt) does not exist. First make that folder with Files mkdir. Then send the same call again.',
  ],
  [
    'move',
    { path: 'gone.txt', target: 'c.txt' },
    answering('move', 'notFound'),
    `there is nothing at "gone.txt" (/w/gone.txt). ${NO_HELP} ${FIND}`,
  ],
  [
    'read',
    { path: 'a.txt/x' },
    answering('read', 'notDirectory'),
    `"a.txt/x" (/w/a.txt/x) leads through something that is not a folder. ${NO_HELP} Instead: look at each part of the path with Files info.`,
  ],
  [
    'info',
    { path: 'a.txt/' },
    answering('stat', 'notDirectory'),
    `"a.txt/" (/w/a.txt/) ends in a slash, and what is there is not a folder. ${NO_HELP} Instead: leave the slash out.`,
  ],
  [
    'write',
    { path: 'a.txt', text: '' },
    answering('write', 'conflict'),
    `"a.txt" (/w/a.txt) already exists; mode "replace" writes over it. Now: a file of 7 bytes is there, version "1". ${BACK}`,
  ],
  [
    'write',
    { path: 'a.txt', text: '', mode: 'replace', expected_version: '0' },
    answering('write', 'conflict'),
    `"a.txt" (/w/a.txt) is not at version "0" any more, and writing all of it anew would lose what changed. Now: it has 2 lines; version "1". Which lines changed is not known here. Its first lines, each after its number:\n1\tone\n2\ttwo\nThat is all of it.\nTo replace all of it knowingly, send the call again with expected_version="1". Decide from what is shown here: there is no need to read it again.`,
  ],
  [
    'mkdir',
    { path: 'd' },
    answering('mkdir', 'conflict', seeing(folderAt('/w/d'))),
    `"d" (/w/d) already exists. Now: a folder is there. ${BACK}`,
  ],
  [
    'delete',
    { path: 'd' },
    answering('remove', 'conflict', seeing(folderAt('/w/d'))),
    `"d" (/w/d) is a folder with things in it. ${NO_HELP} Instead: send it with recursive=true, which removes them too.`,
  ],
  [
    'move',
    { path: 'a.txt', target: 'b.txt' },
    answering('move', 'conflict'),
    `"b.txt" (/w/b.txt) already exists; replace=true writes over it. Now: a file of 1 bytes is there, version "1". ${BACK}`,
  ],
  [
    'read',
    { path: 'a.txt' },
    answering('read', 'conflict'),
    '"a.txt" (/w/a.txt) was replaced while it was opened. Nothing was done; send the same call again.',
  ],
  [
    'read',
    { path: 'd' },
    answering('read', 'unsupported', seeing(folderAt('/w/d'))),
    `"d" (/w/d) is a folder, not a file. ${NO_HELP} Instead: Files list shows what is in it.`,
  ],
  [
    'list',
    { path: 'a.txt' },
    answering('list', 'unsupported'),
    `"a.txt" (/w/a.txt) is a file, not a folder. ${NO_HELP} Instead: Files read shows what is in it.`,
  ],
  [
    'find',
    { path: 'l', pattern: 'x' },
    answering('search', 'unsupported', seeing(linkAt('/w/l'))),
    `"l" (/w/l) is a symbolic link or a special file, which Files does not follow. ${NO_HELP} Instead: use the path the link leads to; with Shell among your tools, it can show that path.`,
  ],
  [
    'write',
    { path: 'a.txt', text: 'x', mode: 'replace' },
    asRead(answering('write', 'capacity')),
    'the disk is full, or the space allowed on it is used up. First free some space, or ask the person to. Then send the same call again.',
  ],
  [
    'delete',
    { path: 'a.txt' },
    answering('remove', 'busy'),
    '"a.txt" (/w/a.txt) is in use by another program or by the system. First end what uses it, or ask the person to. Then send the same call again.',
  ],
  [
    'read',
    { path: 'a.txt' },
    answering('read', 'notAuthorized'),
    'this machine does not let the server read "a.txt" (/w/a.txt): its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
  ],
]

describe('a request to the files that was not done, as the model reads it', () => {
  it.each(cases)('%s %j', async (command, args, environment, said) => {
    const head = ['stale', 'conflict'].some(() => said.includes(' Now: '))
      ? 'changed nothing'
      : 'did not run'
    expect(await run(author, command, args, environment)).toBe(`${command} ${head}: ${said}`)
  })

  it.each<[Reply, string, string]>([
    ['notFound', 'gone', `did not run: there is nothing at "gone" (/w/gone). ${NO_HELP} ${FIND}`],
    [
      'notDirectory',
      'a.txt/x',
      `did not run: "a.txt/x" (/w/a.txt/x) leads through something that is not a folder. ${NO_HELP} Instead: look at each part of the path with Files info.`,
    ],
    [
      'notDirectory',
      'a.txt/',
      `did not run: "a.txt/" (/w/a.txt/) ends in a slash, and what is there is not a folder. ${NO_HELP} Instead: leave the slash out.`,
    ],
    [
      'unsupported',
      'a.txt',
      `did not run: "a.txt" (/w/a.txt) is a file, not a folder. ${NO_HELP} Instead: Files read shows what is in it.`,
    ],
    [
      'conflict',
      'd',
      'did not run: "d" (/w/d) was replaced while it was opened. Nothing was done; send the same call again.',
    ],
    [
      'notAuthorized',
      'd',
      'did not run: this machine does not let the server read "d" (/w/d): its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      'unavailable',
      'd',
      'broke inside: the files of this machine could not be reached. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'unknown',
      'd',
      'broke inside: the file system gave no clear answer for "d" (/w/d). This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ])('list and find tell %s of %s alike', async (reply, path, said) => {
    expect(await run(author, 'list', { path }, answering('list', reply))).toBe(`list ${said}`)
    const find = { path, pattern: 'x' }
    expect(await run(author, 'find', find, answering('search', reply))).toBe(`find ${said}`)
  })

  it('tells a reading that gave no answer from a change whose effect is not known', async () => {
    expect(await run(author, 'read', { path: 'a.txt' }, answering('read', 'unknown'))).toBe(
      'read broke inside: the file system gave no clear answer for "a.txt" (/w/a.txt). This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(await run(author, 'delete', { path: 'a.txt' }, answering('remove', 'unknown'))).toBe(
      'delete: whether "a.txt" (/w/a.txt) was removed is not known. Look with Files info before you send it again.',
    )
  })

  it('does not call a machine that cannot be reached a passing trouble', async () => {
    expect(await run(author, 'read', { path: 'a.txt' }, answering('read', 'unavailable'))).toBe(
      'read broke inside: the files of this machine could not be reached. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })
})

describe('a path outside the files of the session', () => {
  const scoped = (scope: FilesScope, operation: keyof Files, reply: Reply = 'notAuthorized') =>
    answering(operation, reply, { scope })
  const OPEN =
    'Use a path there, or ask the person to change the setting for files outside the workspace.'

  it.each([
    ['read', { path: '/etc/passwd' }, 'read', '"/etc/passwd"', 'read'],
    ['write', { path: '../out.txt', text: 'x' }, 'write', '"../out.txt" (/out.txt)', 'write'],
    ['move', { path: 'a.txt', target: '/tmp/a' }, 'move', '"/tmp/a"', 'write'],
    ['move', { path: '/tmp/a', target: 'a.txt' }, 'move', '"/tmp/a"', 'write'],
    ['copy', { path: '/tmp/a', target: 'a.txt' }, 'copy', '"/tmp/a"', 'read'],
    ['list', { path: '/etc' }, 'list', '"/etc"', 'read'],
    ['find', { path: '/etc', pattern: 'x' }, 'search', '"/etc"', 'read'],
    ['open', { path: '/etc/shot.png' }, 'read', '"/etc/shot.png"', 'read'],
    ['publish', { path: '/etc/passwd' }, 'stat', '"/etc/passwd"', 'read'],
  ] as const)('%s %j names the path, the effect and where it may', async (...row) => {
    const [command, args, operation, name, effect] = row
    const environment = scoped({ read: '/w', write: '/w' }, operation)
    expect(await run(author, command, args, environment)).toBe(
      `${command} did not run: ${name} is outside the files of this session, which may ${effect} only under "/w". ${OPEN}`,
    )
  })

  it('says that a move the machine cannot do lies across two roots, when no root holds both paths', async () => {
    const roots = { read: ['/w', '/b'], write: ['/w', '/b'] }
    const move = (target: string, scope: FilesScope) =>
      run(author, 'move', { path: '/w/a.txt', target }, scoped(scope, 'move', 'unsupported'))
    expect(await move('/b/a.txt', roots)).toBe(
      `move did not run: the paths are under two different roots of the files of this session, and this machine cannot move across them. ${NO_HELP} Instead: Files read and Files write can carry a text across.`,
    )
    expect(await move('/w/c.txt', roots)).toBe(
      `move did not run: this machine cannot move "/w/a.txt" there: the paths are on different disks, or one is a link or a special file. ${NO_HELP}`,
    )
  })
})

describe('a path the scope of the call leaves out', () => {
  const REF = { root: '/w/ref', below: 'deepest' } as const
  const ONLY =
    'this workspace is attached to this session for reference only. Read it, and change nothing in it.'
  const leftOut = (scope: FilesScope, command: string, args: object, at: keyof Files) =>
    run(author, command, { ...args }, answering(at, 'notAuthorized', { scope }))
  const write = (scope: FilesScope, path: string) =>
    leftOut(scope, 'write', { path, text: 'x' }, 'write')

  it('says no workspace is attached when nothing at all may be reached, whatever the setting', async () => {
    const nothing = { read: [], write: [] }
    const why = (path: string, effect: string) =>
      `did not run: ${path} cannot be used: no workspace is attached that this session may ${effect}. Attach a workspace first.`
    expect(await leftOut(nothing, 'read', { path: '/etc/passwd' }, 'read')).toBe(
      `read ${why('"/etc/passwd"', 'read')}`,
    )
    expect(await write(nothing, 'a.txt')).toBe(`write ${why('"a.txt" (/w/a.txt)', 'write')}`)
  })

  it('names the workspace attached for reference only, and not the setting', async () => {
    for (const side of [{ write: '/w' }, {}])
      expect(await write({ ...side, except: { write: [REF] } }, 'ref/a.md')).toBe(
        `write did not run: "ref/a.md" (/w/ref/a.md) is in "/w/ref": ${ONLY}`,
      )
  })

  it('names it when a move or a removal would take with it a folder that holds it', async () => {
    const scope = { except: { write: [REF] } }
    const holds = `"/w" holds "/w/ref", which is left out of this call: ${ONLY}`
    expect(await leftOut(scope, 'move', { path: '/w', target: '/b' }, 'move')).toBe(
      `move did not run: ${holds}`,
    )
    expect(await leftOut(scope, 'delete', { path: '/w', recursive: true }, 'remove')).toBe(
      `delete did not run: ${holds}`,
    )
  })

  it('names the same file in the copy when the path is in the source of one', async () => {
    const source = { root: '/w/src', below: 'all', instead: '/b/copy' } as const
    const copy = 'In your copy it is "/b/copy/lib/a.ts": change it there.'
    const at = '"src/lib/a.ts" (/w/src/lib/a.ts) is in "/w/src"'
    expect(await write({ except: { write: [source] } }, 'src/lib/a.ts')).toBe(
      `write did not run: ${at}: this is the source your copy was made from. ${copy}`,
    )
    const said = { ...source, why: 'Three are in it now.' }
    expect(await write({ except: { write: [said] } }, 'src/lib/a.ts')).toBe(
      `write did not run: ${at}: Three are in it now. ${copy}`,
    )
  })

  it('gives the reason that goes with a root all of which is out, when no other place is named', async () => {
    const kept = { root: '/w/kept', below: 'all', why: 'It is kept as it was' } as const
    expect(await write({ except: { write: [kept] } }, '/w/kept/a')).toBe(
      'write did not run: "/w/kept/a" is in "/w/kept": It is kept as it was. Read it, and change nothing in it.',
    )
  })

  it.each([
    ['read', { path: '/w/ref/a' }, 'read'],
    ['list', { path: '/w/ref' }, 'list'],
    ['find', { path: '/w/ref', pattern: 'x' }, 'search'],
  ] as const)('does not call a root left out of the reads one to write: %s', async (...row) => {
    const [command, args, at] = row
    expect(await leftOut({ except: { read: [REF] } }, command, args, at)).toBe(
      `${command} did not run: "${args.path}" is in "/w/ref": this call may not read there. Nothing in this call changes that: take another way, or tell the person.`,
    )
  })

  it('asks for the plain path when one with `..` cannot be told', async () => {
    expect(await write({ except: { write: [REF] } }, '/w/x/../y')).toBe(
      'write did not run: it cannot be told whether "/w/x/../y" is a file this session may write. Name the path plainly: absolute and without "..".',
    )
  })
})

describe('what is wrong with the arguments of a call', () => {
  it('lists every fault at once: where, what stood there and what it takes', async () => {
    const args = { path: '', offset_bytes: '0', limit_bytes: 0, limt: 1 }
    expect(await run(author, 'read', args, answering('read', 'notFound'))).toBe(
      'read did not run: 4 things to correct. limt: there is no such field here; leave it out. path: it must not be empty; you gave "". offset_bytes: it takes a whole number; you gave "0". limit_bytes: it takes at least 1; you gave 0.',
    )
  })

  it('says how to send a text one call cannot hold', async () => {
    const args = { path: 'a.txt', text: 'x'.repeat(1_048_577) }
    expect(await run(author, 'write', args, answering('write', 'notFound'))).toBe(
      'write did not run: one thing to correct. the arguments: they are nested too deep, or hold too many values.',
    )
  })

  it('asks for a path that needs no working directory when the call has none', async () => {
    const { directory: _none, ...bare } = answering('read', 'invalidInput')
    expect(await run(author, 'read', { path: 'a.txt' }, bare)).toBe(
      'read did not run: one thing to correct. path: it takes an absolute path, because this call has no working directory; you gave "a.txt".',
    )
  })

  it.each([
    ['list', 'list', { limit: 5000 }],
    ['find', 'search', { pattern: 'x', limit: 5000 }],
  ] as const)('tells %s that its limit is more than a page holds', async (command, at, args) => {
    const asked = { path: '/w/a.txt', ...args }
    expect(await run(author, command, asked, answering(at, 'invalidInput'))).toBe(
      `${command} did not run: one thing to correct. limit: one page does not hold that many; leave it out for the most, and go on with after; you gave 5000.`,
    )
    const { directory: _none, ...bare } = answering(at, 'invalidInput')
    const files = {
      ...bare.files,
      stat: async () => ({ kind: 'rejected', requestId: 'r', reason: 'invalidInput' }) as const,
    }
    expect(await run(author, command, { ...asked, path: 'a' }, { ...bare, files })).toBe(
      `${command} did not run: one thing to correct. path: it takes an absolute path, because this call has no working directory; you gave "a".`,
    )
  })

  it.each([
    ['list', { after: 'a/b' }, 'a/b'],
    ['list', { after: '..' }, '..'],
    ['find', { pattern: 'x', after: 'b/c' }, 'b/c'],
    ['find', { pattern: 'x', after: '0:../c' }, '0:../c'],
    ['find', { pattern: 'x', after: '99999999999999999999:c' }, '99999999999999999999:c'],
  ])('asks %s %j to go on after what the page before gave', async (command, args, gave) => {
    const { environment } = filesFixture()
    expect(await run(author, command, { path: '/w', ...args }, environment)).toBe(
      `${command} did not run: one thing to correct. after: it takes the next of the page before, copied whole; leave it out to start again; you gave "${gave}".`,
    )
  })

  it.each([
    [
      'name',
      '[a',
      'invalid',
      'it is no whole glob: close every [ and {, or put \\ before one that is a character of the name',
    ],
    [
      'content',
      'a\nb',
      'invalid',
      'it is looked for within one line, so it takes no line break; send one of its lines',
    ],
    [
      'regex',
      '(?=a)',
      'invalid',
      'it is no RE2 expression: every bracket must be closed, and there is no lookaround and no backreference; for an exact text use match "content"',
    ],
    [
      'regex',
      '(.?){1000}',
      'tooLarge',
      'the expression is too large to run once its counted repeats ({n}, {n,m}) are written out; count less, or look for a part of it',
    ],
  ] as const)('tells what is wrong with the %s %j', async (match, pattern, why, takes) => {
    const { environment } = filesFixture()
    const refused = { kind: 'rejected', requestId: 'r', reason: 'invalidInput' } as const
    const files = { ...environment.files, search: async () => ({ ...refused, pattern: why }) }
    const args = { path: '/w', pattern, match, limit: 5 }
    expect(await run(author, 'find', args, { ...environment, files })).toBe(
      `find did not run: one thing to correct. pattern: ${takes}; you gave ${JSON.stringify(pattern)}.`,
    )
  })

  it('does not take a version for a file that is made', async () => {
    const args = { path: 'c.txt', text: '', expected_version: '1' }
    expect(await run(author, 'write', args, answering('write', 'invalidInput'))).toBe(
      'write did not run: one thing to correct. expected_version: it goes with mode "replace" or "append" only: a file that is made has no version yet; you gave "1".',
    )
  })
})

describe('an edit whose text is not the text of the file', () => {
  const text = 'const one = 1\nconst two = 2\n  return one + two\nconst two = 2\n'
  const environment = () => ({ ...filesFixture({ '/w/a.ts': text }).environment, directory: '/w' })

  it('tells every edit that does not match, the line most like it, and where a text stands twice', async () => {
    const edits = [
      { path: 'a.ts', old_text: 'return one - two', new_text: '' },
      { path: 'a.ts', old_text: 'const one = 1', new_text: 'const one = 3' },
      { path: 'a.ts', old_text: 'const two = 2', new_text: 'const two = 3' },
    ]
    const files = environment()
    expect(await run(author, 'patch', { edits }, files)).toBe(
      'patch did not run: 2 things to correct. edits[0].old_text: it does not stand in "/w/a.ts", letter for letter; the line most like it is 3: "return one + two"; you gave "return one - two". edits[2].old_text: it stands 2 times in "/w/a.ts", at lines 2, 4; take in a line around it, so that it stands there once; you gave "const two = 2".',
    )
  })
})

describe('a page of a text', () => {
  const page = (args: Record<string, unknown>) =>
    run(author, 'read', { path: '/t', ...args }, filesFixture({ '/t': 'ab中c' }).environment)

  it('ends before a character that does not fit, and the next page starts with it', async () => {
    expect(await page({ limit_bytes: 4 })).toContain('next_offset_bytes=2 eof=false\nab\n')
    expect(await page({ offset_bytes: 2 })).toContain('next_offset_bytes=6 eof=true\n中c')
  })

  it('says so when it is asked to start inside a character, or for less than one', async () => {
    expect(await page({ offset_bytes: 3 })).toBe(
      'read did not run: one thing to correct. offset_bytes: it points into the middle of a character; pass the next_offset_bytes of the page before; you gave 3.',
    )
    expect(await page({ offset_bytes: 2, limit_bytes: 1 })).toBe(
      'read did not run: one thing to correct. limit_bytes: one character needs up to 4 bytes; you gave 1.',
    )
  })
})

it('appends to a file that is not there by making it, as the machine answers for it', async () => {
  const fixture = filesFixture()
  const text = await run(
    author,
    'write',
    { path: '/new.log', text: 'first', mode: 'append' },
    fixture.environment,
  )
  expect(text).toContain('write_effect=')
  expect(fixture.text('/new.log')).toBe('first')
})
