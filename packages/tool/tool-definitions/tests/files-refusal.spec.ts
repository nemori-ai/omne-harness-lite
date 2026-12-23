import type { FacilityResult, FilesScope } from '@omne-harness/execution-environment-contract'
import { describe, expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture } from './fixtures/files.ts'
import { run, runRaw, value } from './run-author.ts'

const SETTING = 'the setting for files outside the workspace keeps this call from'

/** A fence that refuses whatever is not under `/work`, and refuses `/work/locked` for its own reason. */
function fenced(
  scope: FilesScope | undefined,
  reason: 'notAuthorized' | 'invalidInput' = 'notAuthorized',
) {
  const fixture = filesFixture({ '/work/a.txt': 'a', '/etc/passwd': 'root' })
  const files = fixture.environment.files
  const gate = <T>(paths: readonly string[], answer: () => Promise<FacilityResult<T>>) =>
    paths.every(path => path.startsWith('/work/') && path !== '/work/locked')
      ? answer()
      : Promise.resolve({ kind: 'rejected', requestId: 'host', reason } as const)
  const environment: FilesAuthorEnvironment = {
    directory: '/work',
    media: fixture.environment.media,
    ...(scope === undefined ? {} : { scope }),
    files: {
      ...files,
      read: request => gate([request.path], () => files.read(request)),
      write: request => gate([request.path], () => files.write(request)),
      move: request => gate([request.path, request.target.path], () => files.move(request)),
      copy: request => gate([request.path, request.target.path], () => files.copy(request)),
    },
  }
  return environment
}

const ACROSS =
  'the paths are under two different roots of the files this session may reach, and this machine cannot move or copy across them'

/** A machine that can do no move at all: what it answers when a rename would cross two volumes. */
function unsupporting(scope: FilesScope | undefined): FilesAuthorEnvironment {
  const fixture = filesFixture({ '/n/a.txt': 'a' })
  return {
    directory: '/n',
    media: fixture.environment.media,
    ...(scope === undefined ? {} : { scope }),
    files: {
      ...fixture.environment.files,
      move: async () => ({ kind: 'rejected', requestId: 'host', reason: 'unsupported' }),
    },
  }
}

const author = value(createFilesAuthor(filesConstruction()))
const read = (environment: FilesAuthorEnvironment, path: string) =>
  run(author, 'read', { path }, environment)

describe('a refusal of the fence, said by the files this call may reach', () => {
  it('names the path, the effect and the setting when the path is outside the scope', async () => {
    const both = fenced({ read: '/work', write: '/work' })
    expect(await read(both, '/etc/passwd')).toBe(
      `rejected request="host" reason=outsideScope path="/etc/passwd" effect=read ${SETTING} reading there`,
    )
    expect(
      await run(author, 'write', { path: '../out.txt', text: 'x', mode: 'create' }, both),
    ).toBe(
      `rejected request="host" reason=outsideScope path="/out.txt" effect=write ${SETTING} writing there`,
    )
  })

  it('names the path of an open outside the scope: opening a picture reads it', async () => {
    const both = fenced({ read: '/work', write: '/work' })
    const opened = (await runRaw(author, 'open', { path: '/etc/shot.png' }, both)) as Readonly<{
      content: readonly Readonly<{ kind: string; text?: string }>[]
    }>
    expect(opened.content.map(block => block.text).join('')).toContain(
      `rejected request="host" reason=outsideScope path="/etc/shot.png" effect=read ${SETTING} reading there`,
    )
  })

  it('names the target of a move when the source may be written and the target may not', async () => {
    const reads = fenced({ write: '/work' })
    expect(await run(author, 'move', { path: '/work/a.txt', target: '/tmp/a.txt' }, reads)).toBe(
      `rejected request="host" reason=outsideScope path="/tmp/a.txt" effect=write ${SETTING} writing there`,
    )
  })

  it('names the source of a move outside the write root, since a move takes its source away', async () => {
    const reads = fenced({ write: '/work' })
    expect(await run(author, 'move', { path: '/tmp/a.txt', target: '/work/a.txt' }, reads)).toBe(
      `rejected request="host" reason=outsideScope path="/tmp/a.txt" effect=write ${SETTING} writing there`,
    )
    expect(await run(author, 'copy', { path: '/tmp/a.txt', target: '/work/a.txt' }, reads)).toBe(
      'rejected request="host" reason=notAuthorized',
    )
  })

  it('says no workspace is attached when nothing at all may be reached, whatever the setting', async () => {
    const nothing = fenced({ read: [], write: [] })
    const why = (doing: string) => `no workspace is attached that this session may use for ${doing}`
    expect(await read(nothing, '/etc/passwd')).toBe(
      `rejected request="host" reason=outsideScope path="/etc/passwd" effect=read ${why('reading')}: attach one first`,
    )
    const made = { path: '/etc/out.txt', text: 'x', mode: 'create' }
    expect(await run(author, 'write', made, nothing)).toBe(
      `rejected request="host" reason=outsideScope path="/etc/out.txt" effect=write ${why('writing')}: attach one first`,
    )
  })

  it('leaves the refusal as it is when the scope does not explain it', async () => {
    const reads = fenced({ write: '/work' })
    expect(await read(reads, '/etc/passwd')).toBe('rejected request="host" reason=notAuthorized')
    expect(await read(fenced({ read: '/work' }), '/work/locked')).toBe(
      'rejected request="host" reason=notAuthorized',
    )
  })

  it('leaves it as it is without a scope, or for a refusal of another kind', async () => {
    expect(await read(fenced(undefined), '/etc/passwd')).toBe(
      'rejected request="host" reason=notAuthorized',
    )
    expect(await read(fenced({ read: '/work' }, 'invalidInput'), '/etc/passwd')).toBe(
      'rejected request="host" reason=invalidInput',
    )
  })

  it('says that a move the machine cannot do lies across two roots, when no root holds both paths', async () => {
    const across = unsupporting({ read: ['/n', '/b'], write: ['/n', '/b'] })
    expect(await run(author, 'move', { path: '/n/a.txt', target: '/b/a.txt' }, across)).toBe(
      `rejected request="host" reason=unsupported ${ACROSS}`,
    )
    // Inside one root the machine has its own reason, and nested roots still share the outer one.
    expect(await run(author, 'move', { path: '/n/a.txt', target: '/n/b.txt' }, across)).toBe(
      'rejected request="host" reason=unsupported',
    )
    const nested = unsupporting({ read: '/n', write: ['/n', '/n/deep'] })
    expect(await run(author, 'move', { path: '/n/a.txt', target: '/n/deep/a.txt' }, nested)).toBe(
      'rejected request="host" reason=unsupported',
    )
    expect(
      await run(author, 'move', { path: '/n/a.txt', target: '/b/a.txt' }, unsupporting(undefined)),
    ).toBe('rejected request="host" reason=unsupported')
  })

  it('does not touch an answer that is done', async () => {
    expect(await read(fenced({ read: '/work' }), '/work/a.txt')).toMatch(/^done /u)
  })
})
