import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  originRef,
  type EnvironmentLease,
  type ExcludedRoot,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { createHostFiles, hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { callFailureText, ToolCallError } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { createAuthorEnvironment } from '../../src/author-environment.ts'
import { callId, principalA, tenantA } from '../coordinator-values.ts'

const bases: string[] = []
afterEach(async () => {
  await Promise.all(bases.splice(0).map(base => rm(base, { recursive: true, force: true })))
})

const LIMITS = {
  resultMaxBytes: 32_768,
  publishMaxBytes: 65_536,
  openMaxBytes: 65_536,
  openVideoMaxBytes: 131_072,
  imageMaxWidth: 64,
  imageMaxHeight: 64,
  imageMaxDecodedBytes: 16_384,
  imageConcurrency: 1,
}
const author = createFilesAuthor({
  kind: 'object',
  entries: Object.entries(LIMITS).map(([key, value]) => ({
    key,
    value: { kind: 'number', lexeme: String(value) },
  })),
})
if ('failure' in author) throw new Error(JSON.stringify(author.failure))
const registration = readToolRegistration(author.ok)
if (registration?.kind !== 'commands') throw new Error('commands')
const { operations } = registration

/** Names a path by the nearest thing there is, as the host naming of a release does. */
async function nearest(path: string): ReturnType<typeof hostObjectToken> {
  return hostObjectToken(path).catch(() => nearest(dirname(path)))
}

function environmentOf(directory: string, files: FilesScope) {
  const host = createHostFiles(files)
  const lease: EnvironmentLease = {
    placement: {
      kind: 'placement',
      binding: { kind: 'host_machine' },
      provider: { name: 'host', generation: '1', version: '1' },
      quotaDomain: 'test',
      filesScope: files,
      continuity: { kind: 'not_guaranteed' },
      requirement: {
        allowedBindings: [{ kind: 'host_machine' }],
        isolation: [],
        facilities: ['files'],
      },
    },
    instance: { id: 'test', generation: '1' },
    continuity: { kind: 'not_guaranteed' },
    facility: key => (key === 'files' ? (host as never) : undefined),
    invalidated: new Promise(() => {}),
    release: async () => ({ kind: 'released' }),
  }
  return createAuthorEnvironment({
    access: { principal: principalA, tenant: tenantA, call: callId('excluded-roots') },
    origin: originRef('test'),
    lease,
    naming: {
      name: async ({ path, role }) =>
        succeed(await nearest(role === 'object' ? path : dirname(path))),
    },
    facts: {
      system: process.platform,
      release: 'test',
      architecture: process.arch,
      facilities: ['files'],
    },
    media: () => undefined,
    directory: { path: directory, workspace: null, files },
  })
}

type Environment = ReturnType<typeof environmentOf>

async function files(environment: Environment, command: string, args: object): Promise<string> {
  const operation = operations.find(([name]) => name === command)?.[1]
  if (operation === undefined) throw new Error(command)
  const text = JSON.stringify(args)
  const parsed = operation.author.parameters.parse({
    original: text,
    effective: text,
    complete: true,
  })
  if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
  const scope = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65_536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65_536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in scope) throw new Error(JSON.stringify(scope.failure))
  const { executor } = operation.author
  const told: typeof executor = {
    ...executor,
    execute: (...given) =>
      executor.execute(...given).catch((error: unknown) => {
        if (error instanceof ToolCallError) return callFailureText(command, error.failure)
        throw error
      }),
  }
  const answer = await executeTool(parsed.ok, told, environment, scope.ok)
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return typeof answer.ok === 'string'
    ? answer.ok
    : String(Reflect.get(answer.ok as object, 'text'))
}

async function snapshot(dir: string): Promise<string> {
  const entries = (await readdir(dir, { recursive: true })).sort()
  const read = entries.map(
    async entry => `${entry}=${await readFile(join(dir, entry), 'utf8').catch(() => '<dir>')}`,
  )
  return (await Promise.all(read)).join('\n')
}

/** A workspace that holds another one, `ref`, which the call may not write. */
async function world(scopeOf: (work: string, out: ExcludedRoot) => FilesScope, whole = false) {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'excluded-roots-')))
  bases.push(work)
  const ref = join(work, 'ref')
  await mkdir(join(ref, 'lib'), { recursive: true })
  await writeFile(join(ref, 'lib', 'a.txt'), 'before')
  await writeFile(join(work, 'own.txt'), 'before')
  const out: ExcludedRoot = whole
    ? { root: ref, below: 'all', instead: join(work, 'copy') }
    : { root: ref, below: 'deepest' }
  return { work, ref, environment: environmentOf(work, scopeOf(work, out)) }
}

const scopes: Readonly<Record<string, (work: string, out: ExcludedRoot) => FilesScope>> = {
  'the workspace round it may be written': (work, out) => ({
    read: work,
    write: work,
    except: { write: [out] },
  }),
  'nothing else is limited': (_work, out) => ({ except: { write: [out] } }),
}

/** Each command that would change something in `ref`, with the path its refusal names. */
const changes: readonly (readonly [command: string, args: object, path: string])[] = [
  ['write', { path: 'ref/new.txt', text: 'x', mode: 'create' }, 'ref/new.txt'],
  ['write', { path: 'ref/lib/a.txt', text: 'x', mode: 'replace' }, 'ref/lib/a.txt'],
  ['edit', { path: 'ref/lib/a.txt', old_text: 'before', new_text: 'x' }, 'ref/lib/a.txt'],
  [
    'patch',
    {
      edits: [
        { path: 'own.txt', old_text: 'before', new_text: 'x' },
        { path: 'ref/lib/a.txt', old_text: 'before', new_text: 'x' },
      ],
    },
    'ref/lib/a.txt',
  ],
  ['mkdir', { path: 'ref/made' }, 'ref/made'],
  ['delete', { path: 'ref/lib/a.txt' }, 'ref/lib/a.txt'],
  ['move', { path: 'ref/lib/a.txt', target: 'a.txt' }, 'ref/lib/a.txt'],
  ['move', { path: 'own.txt', target: 'ref/own.txt' }, 'ref/own.txt'],
  ['copy', { path: 'own.txt', target: 'ref/own.txt' }, 'ref/own.txt'],
]

for (const [when, scopeOf] of Object.entries(scopes))
  describe(`Files in a workspace attached for reference only, when ${when}`, () => {
    it.each(changes)('%s %j changes nothing, and is told so', async (command, args, path) => {
      const w = await world(scopeOf)
      const before = await snapshot(w.work)
      const answer = await files(w.environment, command, args)
      expect(answer).toContain('attached to this session for reference only')
      expect(answer).toContain(join(w.work, path))
      expect(answer).toContain(` is in ${JSON.stringify(w.ref)}: `)
      expect(await snapshot(w.work)).toBe(before)
    })

    it('reads, lists and finds in it, and copies out of it', async () => {
      const w = await world(scopeOf)
      expect(await files(w.environment, 'read', { path: 'ref/lib/a.txt' })).toContain('before')
      expect(await files(w.environment, 'list', { path: 'ref/lib' })).toContain('a.txt')
      const find = { path: 'ref', pattern: 'before', match: 'content', recursive: true }
      expect(await files(w.environment, 'find', find)).toContain('a.txt')
      await files(w.environment, 'copy', { path: 'ref/lib/a.txt', target: 'copied.txt' })
      expect(await readFile(join(w.work, 'copied.txt'), 'utf8')).toBe('before')
    })
  })

it('names the same file in the copy for a change to the source of one', async () => {
  const w = await world((_work, out) => ({ except: { write: [out] } }), true)
  const args = { path: 'ref/lib/a.txt', old_text: 'before', new_text: 'x' }
  const answer = await files(w.environment, 'edit', args)
  expect(answer).toContain('the source your copy was made from')
  expect(answer).toContain(JSON.stringify(join(w.work, 'copy', 'lib', 'a.txt')))
  expect(await readFile(join(w.ref, 'lib', 'a.txt'), 'utf8')).toBe('before')
})
