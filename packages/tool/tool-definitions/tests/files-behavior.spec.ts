import { expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { digestOf, filesConstruction, filesFixture } from './fixtures/files.ts'
import { run, runForProgram, value } from './run-author.ts'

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
  expect(result).toMatch(/^unavailable/)
  expect(result).toContain('entry-name-unavailable')
  expect(result).not.toContain('first')
  expect(result).not.toContain('second')
  expect(result).not.toContain('done')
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
    const text = await run(value(createFilesAuthor(fixture.config)), command, args, environment)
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
  expect(await run(author, 'patch', { edits }, fixture.environment)).toContain(
    'zero target changes',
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
    expect(await run(author, 'patch', { edits }, fixture.environment)).toContain(
      'duplicate-or-overlapping',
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
  expect(result).toContain('unknown batch={"id":"batch-original","generation":"g"}')
  expect(result).toMatch(/^unknown/)
  expect(result).toContain('confirmed published=["/a"] unconfirmed=["/b"]')
  expect(result).toContain('planned diff')
  expect(result).toContain('Do not resubmit')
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

it('says of a change refused for want of room whether the disk is full or what was set aside', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const full = { kind: 'rejected', requestId: 'r', reason: 'capacity' } as const
  const answered = async (answer: typeof full & { full?: 'setAside' }) => {
    const files = { ...fixture.environment.files, write: async () => answer }
    const editing = { path: '/a', old_text: 'before', new_text: 'after' }
    return run(author, 'edit', editing, { ...fixture.environment, files })
  }
  expect(await answered(full)).toMatch(/reason=capacity$/mu)
  expect(await answered({ ...full, full: 'setAside' })).toContain(
    'reason=capacity (the room for what other programs wrote and was set aside is full',
  )
})

it('does not write over a file that changed after an edit read it', async () => {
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
        read: async request => {
          const read = await files.read(request)
          fixture.set('/a', 'theirs')
          return read
        },
      },
    },
  )
  expect(answer).toMatchObject({ failure: { kind: 'failed', effect: 'none' } })
  expect(answer.text).toContain('reason=conflict')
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
      {
        ...fixture.environment,
        files: {
          ...files,
          write: async request => cameUpon(await files.write(request)),
          remove: async request => cameUpon(await files.remove(request)),
        },
      },
    )
    expect(answer.text).toContain('leftover="left-1" an earlier change of this file was stopped')
    expect(answer.text).not.toMatch(/set_aside|another program|person/u)
    if (command === 'edit') expect(answer).toMatchObject({ data: { leftover: 'left-1' } })
  },
)

it('probes version after an unknown single-file edit and distinguishes unchanged vs unverified across all stat outcomes', async () => {
  const fixture = filesFixture({ '/a': 'before' })
  const author = value(createFilesAuthor(fixture.config))
  const emptyEdit = await runForProgram(author, 'patch', { edits: [] }, fixture.environment).catch(
    () => null,
  )
  expect(emptyEdit).toBeNull()
  for (const [reason, expectedKind] of [
    ['unavailable', 'unavailable'],
    ['notAuthorized', 'denied'],
    ['invalidInput', 'invalid'],
    ['effectUnknown', 'unknown'],
  ] as const) {
    const rejEnv: FilesAuthorEnvironment = {
      ...fixture.environment,
      files: {
        ...fixture.environment.files,
        read: async () => ({ kind: 'rejected', requestId: 'r', reason }) as const,
        write: async () => ({ kind: 'rejected', requestId: 'w', reason }) as const,
      },
    }
    const rAns = await runForProgram(author, 'read', { path: '/a' }, rejEnv)
    expect(rAns).toMatchObject({
      failure: { kind: expectedKind, effect: 'none' },
    })
    const wAns = await runForProgram(
      author,
      'write',
      { path: '/a', text: 'after', mode: 'replace' },
      rejEnv,
    )
    expect(wAns).toMatchObject({
      failure: {
        kind: expectedKind,
        effect: expectedKind === 'unknown' ? 'unknown' : 'none',
      },
    })
  }
  const unchangedEnv: FilesAuthorEnvironment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      write: async () => ({ kind: 'unknown', requestId: 'edit-u1' }) as const,
    },
  }
  const unchangedProgram = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    unchangedEnv,
  )
  expect(unchangedProgram.text).toContain('observed_after=unchanged')
  expect(unchangedProgram).toMatchObject({
    failure: { kind: 'unknown', effect: 'none' },
  })
  const unverifiedEnv: FilesAuthorEnvironment = {
    ...fixture.environment,
    files: {
      ...fixture.environment.files,
      write: async input => {
        await fixture.environment.files.write(input)
        return { kind: 'unknown', requestId: 'edit-u2' } as const
      },
    },
  }
  const unverifiedProgram = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    unverifiedEnv,
  )
  expect(unverifiedProgram.text).toContain('observed_after=unverified')
  expect(unverifiedProgram).toMatchObject({
    failure: { kind: 'unknown', effect: 'unknown' },
  })
  const statFailFixture = filesFixture({ '/a': 'before' })
  const statFailEnv: FilesAuthorEnvironment = {
    ...statFailFixture.environment,
    files: {
      ...statFailFixture.environment.files,
      write: async () => ({ kind: 'unknown', requestId: 'edit-u3' }) as const,
      stat: async () => ({ kind: 'unknown', requestId: 'stat-u3' }) as const,
    },
  }
  const statFailProgram = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    statFailEnv,
  )
  expect(statFailProgram.text).toContain('observed_after=unverified')
  expect(statFailProgram).toMatchObject({
    failure: { kind: 'unknown', effect: 'unknown' },
  })
  const statThrowEnv: FilesAuthorEnvironment = {
    ...statFailFixture.environment,
    files: {
      ...statFailFixture.environment.files,
      write: async () => ({ kind: 'unknown', requestId: 'edit-u4' }) as const,
      stat: async () => {
        throw new Error('stat crashed')
      },
    },
  }
  const statThrowProgram = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'before', new_text: 'after' },
    statThrowEnv,
  )
  expect(statThrowProgram.text).toContain('observed_after=unverified')
  expect(statThrowProgram).toMatchObject({
    failure: { kind: 'unknown', effect: 'unknown' },
  })
  const okBatch = await runForProgram(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'before', new_text: 'after' }] },
    statFailFixture.environment,
  )
  expect(okBatch).toMatchObject({ data: { published: ['/a'] } })
  statFailFixture.unknownBatch()
  const unkBatch = await runForProgram(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'after', new_text: 'next' }] },
    statFailFixture.environment,
  )
  expect(unkBatch).toMatchObject({ failure: { kind: 'unknown', effect: 'unknown' } })
  const rejBatchEnv: FilesAuthorEnvironment = {
    ...statFailFixture.environment,
    files: {
      ...statFailFixture.environment.files,
      commitBatch: async () =>
        ({ kind: 'rejected', requestId: 'batch-rej', reason: 'conflict' }) as const,
      write: async () => ({ kind: 'rejected', requestId: 'edit-rej', reason: 'conflict' }) as const,
    },
  }
  const rejBatch = await runForProgram(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'after', new_text: 'next' }] },
    rejBatchEnv,
  )
  expect(rejBatch).toMatchObject({ failure: { kind: 'failed', effect: 'none' } })
  const rejEdit = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'after', new_text: 'next' },
    rejBatchEnv,
  )
  expect(rejEdit.text).toContain('rejected request="edit-rej"')
  expect(rejEdit).toMatchObject({ failure: { kind: 'failed', effect: 'none' } })
  const preflightFail = await runForProgram(
    author,
    'edit',
    { path: '/a', old_text: 'nope', new_text: 'next' },
    statFailFixture.environment,
  )
  expect(preflightFail).toMatchObject({ failure: { kind: 'failed', effect: 'none' } })
  const freshBatchFixture = filesFixture({ '/a': 'after' })
  const committedBatchText = await run(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'after', new_text: 'committed-val' }] },
    freshBatchFixture.environment,
  )
  expect(committedBatchText).toContain('confirmed published=["/a"]\nplanned diff')
  expect(committedBatchText).not.toContain('unconfirmed=')
  const unknownFacilityEnv: FilesAuthorEnvironment = {
    ...freshBatchFixture.environment,
    files: {
      ...freshBatchFixture.environment.files,
      read: async () => ({ kind: 'unknown', requestId: 'read-u' }) as const,
      write: async () => ({ kind: 'unknown', requestId: 'write-u' }) as const,
      commitBatch: async () => ({ kind: 'unknown', requestId: 'batch-u' }) as const,
    },
  }
  const readUnk = await runForProgram(author, 'read', { path: '/a' }, unknownFacilityEnv)
  expect(readUnk).toMatchObject({ failure: { kind: 'unknown', effect: 'none' } })
  const writeUnk = await runForProgram(
    author,
    'write',
    { path: '/a', text: 'z', mode: 'replace' },
    unknownFacilityEnv,
  )
  expect(writeUnk).toMatchObject({ failure: { kind: 'unknown', effect: 'unknown' } })
  const batchFacilityUnkEnv: FilesAuthorEnvironment = {
    ...freshBatchFixture.environment,
    files: {
      ...freshBatchFixture.environment.files,
      commitBatch: async () => ({ kind: 'unknown', requestId: 'batch-u2' }) as const,
    },
  }
  const batchFacilityUnk = await runForProgram(
    author,
    'patch',
    { edits: [{ path: '/a', old_text: 'committed-val', new_text: 'z' }] },
    batchFacilityUnkEnv,
  )
  expect(batchFacilityUnk).toMatchObject({ failure: { kind: 'unknown', effect: 'unknown' } })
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
  ).toContain('exact-match-required (not-found)')
  expect(
    await run(author, 'edit', { path: '/a', old_text: 'dup', new_text: 'x' }, fixture.environment),
  ).toContain('exact-match-required (multiple-matches)')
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

it('says that an expression is too large, and what to do, apart from one that is not well written', async () => {
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  const refused = { kind: 'rejected', requestId: 'host', reason: 'invalidInput' } as const
  const find = (answer: object) => {
    const files = { ...fixture.environment.files, search: async () => ({ ...refused, ...answer }) }
    const args = { path: '/', pattern: '(.?){1000}', match: 'regex' }
    return runForProgram(author, 'find', args, { ...fixture.environment, files })
  }
  expect(await find({})).toMatchObject({
    failure: { kind: 'invalid', message: 'rejected request="host" reason=invalidInput' },
  })
  expect(await find({ pattern: 'tooLarge' })).toMatchObject({
    failure: { kind: 'invalid', message: expect.stringContaining('\nthe expression is too large') },
  })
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
  ).toContain('reason=conflict')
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
  expect(await run(author, 'read', { path: '/a' }, unknown)).toBe('unknown request="original-read"')
})

it('requires a positive safe byte bound and rejects unexpected parameter fields', async () => {
  for (const resultMaxBytes of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(createFilesAuthor(filesConstruction({ resultMaxBytes }))).toMatchObject({
      failure: { reason: 'invalid-field:resultMaxBytes' },
    })
  }
  expect(createFilesAuthor({ kind: 'object', entries: [] })).toHaveProperty('failure')
  const fixture = filesFixture()
  const author = value(createFilesAuthor(fixture.config))
  await expect(
    run(author, 'read', { path: '/a', unexpected: true }, fixture.environment),
  ).rejects.toThrow('unknown-field:unexpected')
})

it('names the item and the key of a malformed edit, and an unknown or missing parameter, by its path', async () => {
  const fixture = filesFixture({ '/a': 'old' })
  const author = value(createFilesAuthor(fixture.config))
  const reject = (command: string, params: object) =>
    run(author, command, params, fixture.environment)
  const edit = { path: '/a', old_text: 'old', new_text: 'new' }
  await expect(reject('patch', { edits: [{ old_text: 'old', new_text: 'new' }] })).rejects.toThrow(
    'missing-field:edits[0].path',
  )
  await expect(
    reject('patch', { edits: [edit, { ...edit, old_text: 'x', replace_all: true }] }),
  ).rejects.toThrow('unknown-field:edits[1].replace_all')
  await expect(reject('patch', { edits: [{ ...edit, old_text: '' }] })).rejects.toThrow(
    'invalid-field:edits[0].old_text',
  )
  await expect(reject('patch', { edits: [{ ...edit, new_text: 7 }] })).rejects.toThrow(
    'invalid-field:edits[0].new_text',
  )
  await expect(reject('patch', { edits: [] })).rejects.toThrow(/invalid-field:edits(?![[.])/u)
  await expect(reject('write', { path: '/b', content: 'x' })).rejects.toThrow(
    'unknown-field:content',
  )
  await expect(reject('write', { text: 'x' })).rejects.toThrow('missing-field:path')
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
  ).toContain('reason=conflict')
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
      expect(result).toContain('truncated bytes')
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
  expect(result).toContain('ambiguous-object-paths')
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
  expect(await run(author, 'read', { path: '/binary' }, environment)).toMatch(
    /^rejected.*unsupported/,
  )
})
