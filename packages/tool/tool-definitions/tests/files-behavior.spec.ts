import type { FileSetAsideFull } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { asRead, digestOf, filesConstruction, filesFixture } from './fixtures/files.ts'
import { failureOf, run, runForProgram, value } from './run-author.ts'

it('fails the entire list when an older provider omits one entry name', async () => {
  const fixture = filesFixture({ '/first': 'a', '/second': 'b' })
  const originalList = fixture.environment.files.list
  const environment: FilesAuthorEnvironment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      list: async input => {
        const result = await originalList(input)
        if (result.kind !== 'done') return result
        return {
          ...result,
          value: {
            ...result.value,
            entries: result.value.entries.map((entry, index) => {
              const copy = { ...entry }
              if (index === 1) Reflect.deleteProperty(copy, 'name')
              return copy
            }),
          },
        }
      },
    },
  }
  const result = await run(
    value(createFilesAuthor(fixture.config)),
    'list',
    { path: '/' },
    environment,
  )
  expect(result).toBe(
    'list broke inside: an entry of "/" came without a name that can be used. This is a fault of the tool, not of your call. Nothing was done.',
  )
})

it.each(['write', 'edit'] as const)(
  'reports the actual replacement effect for %s',
  async command => {
    const fixture = filesFixture({ '/a': 'before' })
    const originalWrite = fixture.environment.files.write
    const environment: FilesAuthorEnvironment = {
      ...fixture.environment,
      files: {
        ...fixture.environment.files,
        write: async input => {
          const result = await originalWrite(input)
          return result.kind === 'done'
            ? { ...result, value: { ...result.value, writeEffect: 'replaced' } }
            : result
        },
      },
    }
    const args =
      command === 'write'
        ? { path: '/a', text: 'after', mode: 'replace' }
        : { path: '/a', old_text: 'before', new_text: 'after' }
    const text = await run(
      value(createFilesAuthor(fixture.config)),
      command,
      args,
      asRead(environment),
    )
    expect(text).toContain('write_effect=replaced')
    expect(fixture.text('/a')).toBe('after')
  },
)

it.each(['move', 'copy'] as const)(
  'forwards replacement and version conditions for %s',
  async command => {
    const fixture = filesFixture({ '/a': 'source', '/b': 'target' })
    const requests: Parameters<FilesAuthorEnvironment['files']['move']>[0][] = []
    const environment: FilesAuthorEnvironment = {
      ...fixture.environment,
      files: {
        ...fixture.environment.files,
        [command]: async (request: Parameters<FilesAuthorEnvironment['files']['move']>[0]) => {
          requests.push(request)
          return fixture.environment.files[command](request)
        },
      },
    }
    const result = await run(
      value(createFilesAuthor(fixture.config)),
      command,
      { path: '/a', target: '/b', replace: true, expected_version: 'source-version' },
      environment,
    )
    expect(result).toMatch(/^done/)
    expect(requests).toEqual([
      { path: '/a', target: { path: '/b' }, replace: true, expectedVersion: 'source-version' },
    ])
  },
)

it('preflights every patch target before any write and commits one versioned batch', async () => {
  const fixture = filesFixture({ '/a': 'a中\r\n', '/b': 'b', '/c': 'c' })
  const author = value(createFilesAuthor(fixture.config))
  const edits = [
    { path: '/a', old_text: 'a', new_text: 'A' },
    { path: '/b', old_text: 'b', new_text: 'B' },
    { path: '/c', old_text: 'absent', new_text: 'C' },
  ]
  expect(await run(author, 'patch', { edits }, fixture.environment)).toBe(
    'patch did not run: one thing to correct. edits[2].old_text: it does not stand in "/c", letter for letter; you gave "absent".',
  )
  expect(fixture.batches).toHaveLength(0)
  expect(fixture.writes).toHaveLength(0)
  expect(fixture.text('/a')).toBe('a中\r\n')
  edits[2] = { path: '/c', old_text: 'c', new_text: 'C' }
  const result = await run(author, 'patch', { edits }, fixture.environment)
  expect(result).toContain('confirmed published=["/a","/b","/c"]')
  expect(result).toContain('--- /a')
  expect(fixture.batches).toHaveLength(1)
  expect(fixture.writes).toHaveLength(0)
  expect(fixture.text('/a')).toBe('A中\r\n')
})

it('rejects duplicate and overlapping patch ranges without a batch', async () => {
  const fixture = filesFixture({ '/a': 'abcdef' })
  const author = value(createFilesAuthor(fixture.config))
  for (const oldTexts of [
    ['abc', 'abc'],
    ['abc', 'bc'],
  ]) {
    const edits = oldTexts.map(old_text => ({ path: '/a', old_text, new_text: 'x' }))
    expect(await run(author, 'patch', { edits }, fixture.environment)).toBe(
      `patch did not run: one thing to correct. edits[1].old_text: it overlaps edits[0].old_text in "/a"; put both changes into one edit; you gave "${oldTexts[1]}".`,
    )
  }
  expect(fixture.batches).toHaveLength(0)
  expect(fixture.text('/a')).toBe('abcdef')
})

it('reports the original unknown batch with confirmed scope and planned diff without retry', async () => {
  const fixture = filesFixture({ '/a': 'a', '/b': 'b' })
  fixture.unknownBatch()
  const author = value(createFilesAuthor(fixture.config))
  const result = await run(
    author,
    'patch',
    {
      edits: [
        { path: '/a', old_text: 'a', new_text: 'A' },
        { path: '/b', old_text: 'b', new_text: 'B' },
      ],
    },
    fixture.environment,
  )
  expect(result).toBe(
    'patch: whether every file was changed (changed: "/a"; not confirmed: "/b") is not known. Look with Files info on each file that is not confirmed before you send it again.',
  )
  expect(result).toBe(
    'patch: whether every file was changed (changed: "/a"; not confirmed: "/b") is not known. Look with Files info on each file that is not confirmed before you send it again.',
  )
  expect(fixture.batches).toHaveLength(1)
})

it('edits on the condition of the content it read, and of the version where content cannot be checked', async () => {
  const editing = { path: '/a', old_text: 'before', new_text: 'after' }
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const done = await runForProgram(author, 'edit', editing, fixture.environment)
  expect(done.text).not.toContain('set_aside')
  expect(fixture.writes).toEqual([{ path: '/a', digest: digestOf('before') }])

  const plain = filesFixture({ '/a': 'before' })
  plain.withoutContentChecks()
  await runForProgram(author, 'edit', editing, plain.environment)
  expect(plain.writes).toEqual([{ path: '/a', expectedVersion: '1' }])
  expect(plain.text('/a')).toBe('after')
})

it('patches on the condition of the contents it read, and of the versions where content cannot be checked', async () => {
  const edits = [
    { path: '/a', old_text: 'a', new_text: 'A' },
    { path: '/b', old_text: 'b', new_text: 'B' },
  ]
  const fixture = filesFixture({ '/a': 'a', '/b': 'b' })
  const author = value(createFilesAuthor(fixture.config))
  fixture.keptOfBatch.push({ path: '/b', kept: { id: 'aside-2' } })
  fixture.leftoverOfBatch.push({ path: '/a', kept: { id: 'left-1' } })
  const done = await runForProgram(author, 'patch', { edits }, fixture.environment)
  expect(fixture.batches).toMatchObject([
    [
      { path: '/a', expected: { digest: digestOf('a') } },
      { path: '/b', expected: { digest: digestOf('b') } },
    ],
  ])
  expect(done.text).toContain('set_aside="aside-2" another program wrote to "/b"')
  expect(done.text).toContain('leftover="left-1" an earlier change of "/a" was stopped midway')
  expect(done).toMatchObject({
    data: {
      published: ['/a', '/b'],
      set_aside: [{ path: '/b', id: 'aside-2' }],
      leftover: [{ path: '/a', id: 'left-1' }],
    },
  })

  const plain = filesFixture({ '/a': 'a', '/b': 'b' })
  plain.withoutContentChecks()
  expect(await runForProgram(author, 'patch', { edits }, plain.environment)).not.toHaveProperty(
    'data.set_aside',
  )
  expect(plain.batches).toMatchObject([
    [
      { path: '/a', expectedVersion: '1' },
      { path: '/b', expectedVersion: '1' },
    ],
  ])
  expect(plain.text('/b')).toBe('B')
})

it('says what was set aside of a patch that is not known to have come to its end', async () => {
  const fixture = filesFixture({ '/a': 'a', '/b': 'b' })
  const author = value(createFilesAuthor(fixture.config))
  fixture.unknownBatch()
  fixture.keptOfBatch.push({ path: '/b', kept: { id: 'aside-2' } })
  fixture.leftoverOfBatch.push({ path: '/a', kept: { id: 'left-1' } })
  const edits = [
    { path: '/a', old_text: 'a', new_text: 'A' },
    { path: '/b', old_text: 'b', new_text: 'B' },
  ]
  expect(await run(author, 'patch', { edits }, fixture.environment)).toBe(
    'patch: whether every file was changed (changed: "/a"; not confirmed: "/b"; set aside: what another program wrote to "/b" as aside-2, what an earlier change left beside "/a" as left-1) is not known. Look with Files info on each file that is not confirmed before you send it again.',
  )
})

it('says of a change refused for want of room whether the disk is full or what was set aside', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const full = { kind: 'rejected', requestId: 'r', reason: 'capacity' } as const
  const answered = async (answer: typeof full | FileSetAsideFull) => {
    const files = { ...fixture.environment.files, write: async () => answer }
    const editing = { path: '/a', old_text: 'before', new_text: 'after' }
    return run(author, 'edit', editing, { ...fixture.environment, files })
  }
  expect(await answered(full)).toBe(
    'edit did not run: the disk is full, or the space allowed on it is used up. First free some space, or ask the person to. Then send the same call again.',
  )
  expect(await answered({ ...full, full: 'setAside', freesAtMs: 86_400_000 })).toBe(
    'edit did not run: the room this server has for what other programs write to a file while it is changed is full, though the disk is not, and without that room the change could lose their work. First wait until 1970-01-02T00:00:00.000Z, when the oldest in it is let go, or ask the person to give that room more space. Then send the same call again.',
  )
  expect(await answered({ ...full, full: 'tooLargeToSetAside', mostBytes: 5 })).toBe(
    'edit did not run: "/a" is too large for the room this server has for what other programs write to a file while it is changed: it holds files of up to 5 bytes, and without that room the change could lose their work. Sending it again will not help. Instead: write the new text to another file, or ask the person to give that room more space.',
  )
})

it('says where that is which another program wrote into an edit that was taken back', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const met = { kind: 'rejected', requestId: 'r', reason: 'conflict', present: null } as const
  const files = {
    ...fixture.environment.files,
    write: async () => ({ ...met, kept: { id: 'aside-1' } }),
  }
  const editing = { path: '/a', old_text: 'before', new_text: 'after' }
  expect(await run(author, 'edit', editing, { ...fixture.environment, files })).toContain(
    'another program wrote into the new text before it was taken back, and that is not in the file but was set aside as aside-1: tell the person',
  )
  const write = async () => ({ kind: 'unknown', requestId: 'r', kept: { id: 'aside-2' } }) as const
  const unseen = async () => ({ kind: 'rejected', requestId: 'r', reason: 'unavailable' }) as const
  const environmentOf = (own: Partial<typeof files>) => ({
    ...fixture.environment,
    files: { ...files, write, ...own },
  })
  const aside =
    '(what another program wrote to it meanwhile was set aside as aside-2: tell the person)'
  expect(await run(author, 'edit', editing, environmentOf({}))).toContain(
    `the file is still at the version it had ${aside}`,
  )
  expect(await run(author, 'edit', editing, environmentOf({ stat: unseen }))).toBe(
    `edit: whether "/a" was written ${aside} is not known. Look with Files info before you send it again.`,
  )
})

it('says that nothing guards the very moment of the write where the disk cannot check the text at it', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const { files } = fixture.environment
  const environment: FilesAuthorEnvironment = {
    ...fixture.environment,
    files: {
      ...files,
      write: async request =>
        request.expected === undefined
          ? files.write(request)
          : { kind: 'rejected', requestId: 'r', reason: 'unsupported' },
      commitBatch: async request =>
        request.entries.some(entry => 'expected' in entry)
          ? { kind: 'rejected', requestId: 'r', reason: 'unsupported' }
          : files.commitBatch(request),
    },
  }
  const note = 'unguarded=true this disk cannot check the text at the very moment of the write'
  const editing = { path: '/a', old_text: 'before', new_text: 'after' }
  const edited = await runForProgram(author, 'edit', editing, environment)
  expect(edited).toMatchObject({ data: { unguarded: true } })
  expect(edited.text).toContain(note)
  const edits = [{ path: '/a', old_text: 'after', new_text: 'last' }]
  const patched = await runForProgram(author, 'patch', { edits }, environment)
  expect(patched).toMatchObject({ data: { unguarded: true } })
  expect(patched.text).toContain(note)
  expect(fixture.text('/a')).toBe('last')
  const guarded = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'last', new_text: 'end' },
    fixture.environment,
  )
  expect(guarded.text).not.toContain('unguarded')
})

it('judges an edit anew when the file changed after it was read, and does not write over it', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const { files } = fixture.environment
  const answer = await run(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    {
      ...fixture.environment,
      files: {
        ...files,
        read: async request => {
          const read = await files.read(request)
          fixture.set('/a', 'theirs')
          return read
        },
      },
    },
  )
  expect(answer).toBe(
    'edit did not run: one thing to correct. old_text: it does not stand in "/a", letter for letter; you gave "before".',
  )
  expect(fixture.text('/a')).toBe('theirs')
})

it('says so when what another program wrote during an edit was set aside', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const { files } = fixture.environment
  const answer = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    {
      ...fixture.environment,
      files: {
        ...files,
        write: async request => {
          const written = await files.write(request)
          return written.kind === 'done'
            ? { ...written, value: { ...written.value, kept: { id: 'aside-1' } } }
            : written
        },
      },
    },
  )
  expect(answer.text).toContain('set_aside="aside-1"')
  expect(answer).toMatchObject({ data: { set_aside: 'aside-1' } })
})

it.each([
  ['edit', { old_text: 'before', new_text: 'after' }],
  ['write', { text: 'after', mode: 'replace' }],
  ['write', { text: 'after', mode: 'append' }],
  ['delete', {}],
] as const)(
  'says of what a stopped change had left no more than that when %s comes upon it',
  async (command, args) => {
    const fixture = filesFixture({ '/a': 'before' })
    const author = value(createFilesAuthor(fixture.config))
    const { files } = fixture.environment
    const cameUpon = <T>(answer: T) => {
      const done = answer as { value: object }
      return { ...answer, value: { ...done.value, leftover: { id: 'left-1' } } } as T
    }
    const answer = await runForProgram(
      author,
      command,
      { path: '/a', ...args },
      asRead({
        ...fixture.environment,
        files: {
          ...files,
          write: async request => cameUpon(await files.write(request)),
          remove: async request => cameUpon(await files.remove(request)),
        },
      }),
    )
    expect(answer.text).toContain('leftover="left-1" an earlier change of this file was stopped')
    expect(answer.text).not.toMatch(/set_aside|another program|person/u)
    if (command === 'edit') expect(answer).toMatchObject({ data: { leftover: 'left-1' } })
  },
)

it('says of each way a read or a change can fail what stands now, for a program as for the model', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const emptyEdit = await runForProgram(author, 'patch', { edits: [] }, fixture.environment).catch(
    () => null,
  )
  expect(emptyEdit).toBeNull()
  const change = { path: '/a', old_text: 'before', new_text: 'after' }
  const failed = async (command: string, params: object, environment: FilesAuthorEnvironment) =>
    callFailureText(
      command,
      await failureOf(() => runForProgram(author, command, params, environment)),
    )
  const filesWith = (own: Partial<FilesAuthorEnvironment['files']>): FilesAuthorEnvironment => ({
    ...fixture.environment,
    files: { ...fixture.environment.files, ...own },
  })
  for (const [reason, read, written] of [
    [
      'unavailable',
      'read broke inside: the files of this machine could not be reached. This is a fault of the tool, not of your call. Nothing was done.',
      'write broke inside: the files of this machine could not be reached. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'notAuthorized',
      'read did not run: this machine does not let the server read "/a": its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
      'write did not run: this machine does not let the server change "/a": its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      'invalidInput',
      'read did not run: one thing to correct. path: this machine does not take these arguments: the path must name a file or folder on it, and a page must not be larger than its largest; you gave "/a".',
      'write did not run: one thing to correct. path: this machine does not take these arguments: the path must name a file or folder on it; you gave "/a".',
    ],
    [
      'effectUnknown',
      'read broke inside: the file system gave no clear answer for "/a". This is a fault of the tool, not of your call. Nothing was done.',
      'write broke inside: the file system gave no clear answer for "/a". This is a fault of the tool, not of your call. Nothing was done.',
    ],
  ] as const) {
    const refusing = filesWith({
      read: async () => ({ kind: 'rejected', requestId: 'r', reason }) as const,
      write: async () => ({ kind: 'rejected', requestId: 'w', reason }) as const,
    })
    expect(await failed('read', { path: '/a' }, refusing)).toBe(read)
    const replacing = { path: '/a', text: 'after', mode: 'replace' }
    expect(await failed('write', replacing, refusing)).toBe(written)
  }
  const unknown = { kind: 'unknown', requestId: 'u' } as const
  const { write } = fixture.environment.files
  const lost = async (input: Parameters<typeof write>[0]) => {
    await write(input)
    return unknown
  }
  const crashed = async () => {
    throw new Error('stat crashed')
  }
  for (const [own, text] of [
    [
      { write: async () => unknown },
      'edit broke inside: the write of "/a" gave no clear answer, but the file is still at the version it had. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      { write: async () => unknown, stat: async () => unknown },
      'edit: whether "/a" was written is not known. Look with Files info before you send it again.',
    ],
    [
      { write: async () => unknown, stat: crashed },
      'edit: whether "/a" was written is not known. Look with Files info before you send it again.',
    ],
    [
      { write: lost },
      'edit: whether "/a" was written is not known. Look with Files info before you send it again.',
    ],
  ] as const)
    expect(await failed('edit', change, filesWith(own))).toBe(text)
  const conflict = { kind: 'rejected', requestId: 'c', reason: 'conflict' } as const
  const refusing = filesWith({ commitBatch: async () => conflict, write: async () => conflict })
  const next = { path: '/a', old_text: 'after', new_text: 'next' }
  expect(await failed('patch', { edits: [next] }, refusing)).toBe(
    'patch did not run: something else is writing to "/a" at this moment: in 3 tries it changed each time before it could be written. Nothing was done; send the same call again in a minute.',
  )
  expect(await failed('edit', next, refusing)).toBe(
    'edit did not run: something else is writing to "/a" at this moment: in 3 tries it changed each time before it could be written. Nothing was done; send the same call again in a minute.',
  )
  expect(await failed('edit', change, fixture.environment)).toBe(
    'edit did not run: one thing to correct. old_text: it does not stand in "/a", letter for letter; you gave "before".',
  )
  expect(
    await runForProgram(author, 'patch', { edits: [next] }, fixture.environment),
  ).toMatchObject({
    data: { published: ['/a'] },
  })
  fixture.unknownBatch()
  const last = { path: '/a', old_text: 'next', new_text: 'last' }
  expect(await failed('patch', { edits: [last] }, fixture.environment)).toBe(
    'patch: whether every file was changed (changed: "/a"; not confirmed: none) is not known. Look with Files info on each file that is not confirmed before you send it again.',
  )
  const freshBatchFixture = filesFixture({ '/a': 'after' })
  const committedBatchText = await run(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'after', new_text: 'committed-val' }] },
    freshBatchFixture.environment,
  )
  expect(committedBatchText).toContain('confirmed published=["/a"]\napplied diff')
  expect(committedBatchText).not.toContain('unconfirmed=')
  const silent = async () => unknown
  const lostAll = filesWith({ read: silent, write: silent, commitBatch: silent })
  expect(await failed('read', { path: '/a' }, lostAll)).toBe(
    'read broke inside: the file system gave no clear answer for "/a". This is a fault of the tool, not of your call. Nothing was done.',
  )
  const unsaid = filesWith({ commitBatch: silent })
  expect(await failed('patch', { edits: [last] }, unsaid)).toBe(
    'patch: whether the files were changed ("/a") is not known. Look with Files info on each of them before you send it again.',
  )
})

it('distinguishes not-found vs multiple-matches in edit and marks a read that is not at the end as incomplete', async () => {
  const fixture = filesFixture({ '/a': 'dup and dup' })
  const author = value(createFilesAuthor(fixture.config))
  expect(
    await run(
      author,
      'edit',
      { path: '/a', old_text: 'missing', new_text: 'x' },
      fixture.environment,
    ),
  ).toBe(
    'edit did not run: one thing to correct. old_text: it does not stand in "/a", letter for letter; you gave "missing".',
  )
  expect(
    await run(author, 'edit', { path: '/a', old_text: 'dup', new_text: 'x' }, fixture.environment),
  ).toBe(
    'edit did not run: one thing to correct. old_text: it stands 2 times in "/a", at lines 1, 1; take in a line around it, so that it stands there once; you gave "dup".',
  )
  const partial = await run(author, 'read', { path: '/a', limit_bytes: 3 }, fixture.environment)
  expect(partial).toContain('eof=false')
  expect(partial).toContain('[incomplete: eof=false; pass offset_bytes=3 to continue]')
  const full = await run(author, 'read', { path: '/a' }, fixture.environment)
  expect(full).toContain('eof=true')
  expect(full).not.toContain('[incomplete:')
})

it('uses real entry names and preserves read and stat observations', async () => {
  const fixture = filesFixture({ '/中文': '中文\r\n末尾' })
  const author = value(createFilesAuthor(fixture.config))
  const listing = await run(author, 'list', { path: '/' }, fixture.environment)
  expect(listing).toContain('"中文"\tfile')
  expect(listing).toContain('next="last"')
  const read = await run(author, 'read', { path: '/中文' }, fixture.environment)
  expect(read).toContain('中文\r\n末尾')
  expect(read).toContain('eof=true')
  expect(read).toContain('version="1"')
  const info = await run(author, 'info', { path: '/中文' }, fixture.environment)
  expect(info).toContain('size_bytes=14 modified_ms=123')
  expect(info).toContain('binary_sample=no-binary-observed')
  expect(info).toContain('bounded observation')
})

it('lists an entry whose name has a backslash as it is, beside the others', async () => {
  const fixture = filesFixture({ '/a\\b': 'x', '/plain': 'y' })
  const author = value(createFilesAuthor(fixture.config))
  const listing = await run(author, 'list', { path: '/' }, fixture.environment)
  expect(listing).toContain(`${JSON.stringify('a\\b')}\tfile`)
  expect(listing).toContain('"plain"\tfile')
  const read = await runForProgram(author, 'list', { path: '/' }, fixture.environment)
  expect(read).toMatchObject({ data: { entries: [{ name: 'a\\b' }, { name: 'plain' }] } })
})

it('finds by part of a name or by a glob, by text or by expression, and says what a search leaves out', async () => {
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  const asked = async (args: object) => {
    await run(author, 'find', { path: '/', ...args }, fixture.environment)
    return fixture.searches.at(-1)
  }
  expect(await asked({ pattern: 'a\\b' })).toMatchObject({
    pattern: { by: 'name', glob: '*a\\\\b*' },
  })
  expect(await asked({ pattern: '*.ts' })).toMatchObject({ pattern: { by: 'name', glob: '*.ts' } })
  expect(await asked({ pattern: 'src/a' })).toMatchObject({
    pattern: { by: 'name', glob: 'src/a' },
  })
  expect(await asked({ pattern: 'a.b', match: 'content' })).toEqual({
    path: '/',
    pattern: { by: 'text', text: 'a.b' },
    recursive: false,
    ignoreCase: false,
    excludeDirectories: [],
    ignoreFiles: [],
  })
  const all = { recursive: true, ignore_case: true, exclude: ['dep'], gitignore: true, limit: 5 }
  expect(await asked({ pattern: 'a.b', match: 'regex', ...all, after: '3:a:b/c' })).toEqual({
    path: '/',
    pattern: { by: 'regex', regex: 'a.b' },
    recursive: true,
    ignoreCase: true,
    excludeDirectories: ['dep'],
    ignoreFiles: ['.gitignore'],
    limit: 5,
    after: { path: 'a:b/c', line: 3 },
  })
  expect(await asked({ pattern: 'a', after: '0:d' })).toMatchObject({ after: { path: 'd' } })
})

it('gives a match in the text read out of a file with its place, not a number that nobody can open', async () => {
  const fixture = filesFixture()
  const files: typeof fixture.environment.files = {
    ...fixture.environment.files,
    search: async request => {
      const found = await fixture.environment.files.search(request)
      if (found.kind !== 'done') return found
      const line = { number: 12, excerpt: '付款方式 › 第 2 段\t违约金 5%', readOut: true } as const
      const hits = [{ ...found.value.hits[0]!, path: '/合同.docx', line }]
      return { ...found, value: { ...found.value, hits } }
    },
  }
  const author = value(createFilesAuthor(fixture.config))
  const asked = { path: '/', pattern: '违约金', match: 'content' }
  const environment = { ...fixture.environment, files }
  expect(await run(author, 'find', asked, environment)).toContain(
    '"/合同.docx": 付款方式 › 第 2 段\t违约金 5%\n',
  )
  expect(await runForProgram(author, 'find', asked, environment)).toMatchObject({
    data: { hits: [{ path: '/合同.docx', line: null, text: '付款方式 › 第 2 段\t违约金 5%' }] },
  })
})

it('gives the line of a match, what was skipped with the paths worth a look, and how to go on', async () => {
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  const find = (args: object) =>
    run(author, 'find', { path: '/', pattern: 'x', ...args }, fixture.environment)
  const lines = await find({ match: 'content' })
  expect(lines).toContain('"/text-hit":3: the line\n')
  expect(lines).toContain('\nskipped ignored=2\n')
  expect(lines).toContain('\nskipped unreadable=4 ("/1", "/2", "/3", ...)\n')
  expect(lines).toContain(
    '[incomplete: stopped by time; pass after="3:a:b/c" with the same arguments to continue]',
  )
  expect(await find({})).toContain('\n"/name-hit"\n')
})

it('passes file mutations through the facade and preserves refusal and unknown confirmations', async () => {
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  expect(
    await run(author, 'write', { path: '/a', text: '新\r\n', mode: 'create' }, fixture.environment),
  ).toContain('done')
  expect(fixture.text('/a')).toBe('新\r\n')
  expect(
    await run(
      author,
      'write',
      { path: '/a', text: 'bad', mode: 'replace', expected_version: 'stale' },
      fixture.environment,
    ),
  ).toBe(
    'write changed nothing: "/a" is not at version "stale" any more, and writing all of it anew would lose what changed. Now: it has 1 line; version "1". Which lines changed is not known here. Its first lines, each after its number:\n1\t新\nThat is all of it.\nTo replace all of it knowingly, send the call again with expected_version="1". Decide from what is shown here: there is no need to read it again.',
  )
  for (const command of ['copy', 'move'])
    expect(await run(author, command, { path: '/a', target: '/b' }, fixture.environment)).toContain(
      'target="/b"',
    )
  expect(await run(author, 'mkdir', { path: '/dir' }, fixture.environment)).toContain('done')
  expect(await run(author, 'delete', { path: '/a' }, fixture.environment)).toContain('removed=')
  const unknown = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      read: async () => ({ kind: 'unknown', requestId: 'original-read' }) as const,
    },
  }
  expect(await run(author, 'read', { path: '/a' }, unknown)).toBe(
    'read broke inside: the file system gave no clear answer for "/a". This is a fault of the tool, not of your call. Nothing was done.',
  )
})

it('requires a positive safe byte bound and rejects unexpected parameter fields', async () => {
  for (const resultMaxBytes of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(createFilesAuthor(filesConstruction({ resultMaxBytes }))).toMatchObject({
      failure: { reason: expect.stringMatching(/^resultMaxBytes: it /u) },
    })
  }
  expect(createFilesAuthor({ kind: 'object', entries: [] })).toHaveProperty('failure')
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  await expect(
    run(author, 'read', { path: '/a', unexpected: true }, fixture.environment),
  ).resolves.toBe(
    'read did not run: one thing to correct. unexpected: there is no such field here; leave it out.',
  )
})

it('names the item and the key of a malformed edit, and an unknown or missing parameter, by its path', async () => {
  const fixture = filesFixture({ '/a': 'old' })
  const author = value(createFilesAuthor(fixture.config))
  const reject = (command: string, params: object) =>
    run(author, command, params, fixture.environment)
  const edit = { path: '/a', old_text: 'old', new_text: 'new' }
  await expect(reject('patch', { edits: [{ old_text: 'old', new_text: 'new' }] })).resolves.toBe(
    'patch did not run: one thing to correct. edits[0].path: it is missing; it takes text in quotes.',
  )
  await expect(
    reject('patch', { edits: [edit, { ...edit, old_text: 'x', replace_all: true }] }),
  ).resolves.toBe(
    'patch did not run: one thing to correct. edits[1].replace_all: there is no such field here; leave it out.',
  )
  await expect(reject('patch', { edits: [{ ...edit, old_text: '' }] })).resolves.toBe(
    'patch did not run: one thing to correct. edits[0].old_text: it must not be empty; you gave "".',
  )
  await expect(reject('patch', { edits: [{ ...edit, new_text: 7 }] })).resolves.toBe(
    'patch did not run: one thing to correct. edits[0].new_text: it takes text in quotes; you gave 7.',
  )
  await expect(reject('patch', { edits: [] })).resolves.toBe(
    'patch did not run: one thing to correct. edits: it takes at least 1 items; you gave a list of 0.',
  )
  await expect(reject('write', { path: '/b', content: 'x' })).resolves.toBe(
    'write did not run: 2 things to correct. content: there is no such field here; leave it out. text: it is missing; it takes text in quotes.',
  )
  await expect(reject('write', { text: 'x' })).resolves.toBe(
    'write did not run: one thing to correct. path: it is missing; it takes text in quotes.',
  )
})

it('reads edit pages across new handle generations and split UTF-8 while rejecting changed versions', async () => {
  const fixture = filesFixture({ '/a': '\ufeff中文old\r\n末' })
  const author = value(createFilesAuthor(fixture.config))
  let changing = false
  const environment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      read: async (args: Parameters<typeof fixture.environment.files.read>[0]) => {
        const result = await fixture.environment.files.read({ ...args, limitBytes: 2 })
        if (result.kind !== 'done') return result
        return {
          ...result,
          value: {
            ...result.value,
            version: changing && (args.offsetBytes ?? 0) > 0 ? '2' : '1',
            handle: { ...result.value.handle, generation: String(args.offsetBytes ?? 0) },
          },
        }
      },
    },
  }
  expect(
    await run(author, 'edit', { path: '/a', old_text: 'old', new_text: 'new' }, environment),
  ).toContain('applied diff')
  expect(fixture.text('/a')).toBe('\ufeff中文new\r\n末')
  changing = true
  expect(
    await run(author, 'edit', { path: '/a', old_text: 'new', new_text: 'wrong' }, environment),
  ).toBe(
    'edit did not run: something else is writing to "/a" at this moment: in 3 tries it changed each time before it could be written. Nothing was done; send the same call again in a minute.',
  )
  expect(fixture.writes).toHaveLength(1)
})

it('bounds the complete Files text in UTF-8 and retains content head and tail', async () => {
  const fixture = filesFixture({ '/a': '首' + '中文'.repeat(500) + '尾' })
  for (const maximum of [1, 32, 512]) {
    const author = value(createFilesAuthor(filesConstruction({ resultMaxBytes: maximum })))
    const result = await run(author, 'read', { path: '/a', limit_bytes: 4096 }, fixture.environment)
    expect(new TextEncoder().encode(result).byteLength).toBeLessThanOrEqual(maximum)
    expect(result).not.toContain('�')
    if (maximum === 512) {
      expect(result).toContain('首')
      expect(result).toContain('尾')
      expect(result).toContain(' are not shown here]')
    }
  }
})

it('rejects duplicate construction fields rather than taking the last value', () => {
  const complete = filesConstruction()
  if (complete.kind !== 'object') throw new Error('object')
  const field = { key: 'resultMaxBytes', value: { kind: 'number', lexeme: '512' } } as const
  expect(createFilesAuthor(complete)).toHaveProperty('ok')
  expect(
    createFilesAuthor({ kind: 'object', entries: [...complete.entries, field] }),
  ).toHaveProperty('failure')
})

it('rejects aliased patch paths that identify the same object before commit', async () => {
  const fixture = filesFixture({ '/a': 'abc', '/alias': 'abc' })
  const author = value(createFilesAuthor(fixture.config))
  const environment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      read: async (args: Parameters<typeof fixture.environment.files.read>[0]) =>
        fixture.environment.files.read({ ...args, path: '/a' }),
    },
  }
  const result = await run(
    author,
    'patch',
    {
      edits: [
        { path: '/a', old_text: 'a', new_text: 'A' },
        { path: '/alias', old_text: 'b', new_text: 'B' },
      ],
    },
    environment,
  )
  expect(result).toBe(
    'patch did not run: "/alias" and "/a" are one file under two paths. Sending it again will not help. Instead: name the file by one path in every edit.',
  )
  expect(fixture.batches).toHaveLength(0)
  expect(fixture.writes).toHaveLength(0)
})

it('reports text-decoding refusal and bounded binary evidence without a successful text status', async () => {
  const fixture = filesFixture({ '/binary': '\0abc' })
  const author = value(createFilesAuthor(fixture.config))
  expect(await run(author, 'info', { path: '/binary' }, fixture.environment)).toContain(
    'binary_sample=binary-observed',
  )
  const environment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      read: async (args: Parameters<typeof fixture.environment.files.read>[0]) => {
        const result = await fixture.environment.files.read(args)
        return result.kind === 'done'
          ? { ...result, value: { ...result.value, bytes: new Uint8Array([0xff]) } }
          : result
      },
    },
  }
  expect(await run(author, 'read', { path: '/binary' }, environment)).toBe(
    'read did not run: "/binary" is not UTF-8 text. Sending it again will not help. Instead: open shows a picture, a recording, a PDF, an Office file or a video; with Shell among your tools, convert another file there first.',
  )
})
