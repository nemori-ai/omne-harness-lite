import { createAssetsContribution, type AuthorQuestions } from '@omne-harness/assets-access'
import type { PackageReader } from '@omne-harness/assets'
import { describe, expect, it } from 'vitest'
import { fixtureLogin, loginIdentity } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const PART = 262_144
const call = {
  principal: loginIdentity(ALICE),
  messageId: 'm-1',
  signal: new AbortController().signal,
} as never

type Input = Parameters<typeof createAssetsContribution>[0]
const acting: Input['principals'] = { actingFor: async () => ({ ok: 'alice' as never }) }

function handlers(questions: Partial<AuthorQuestions> | undefined, principals = acting) {
  return createAssetsContribution({
    principals,
    settings: () => undefined,
    categories: () => undefined,
    management: () => undefined,
    changes: () => undefined,
    ...(questions !== undefined && { questions: questions as AuthorQuestions }),
  }).operations
}

const ASK = {
  tenant: ALICE.tenant,
  command: 'impact',
  params: { kind: 'object', entries: [] },
  upload: 'up-1',
} as never
const READ = { tenant: ALICE.tenant, category: 'plugin', name: 'notes' }

function reader(files: Readonly<Record<string, Uint8Array>>): PackageReader {
  return {
    manifest: async () => ({
      ok: {
        entries: Object.entries(files).map(([path, bytes]) => ({
          path,
          bytes: bytes.byteLength,
          digest: `d-${path}`,
        })),
      },
    }),
    open: async (path, digest) =>
      files[path] !== undefined && digest === `d-${path}`
        ? { ok: files[path] }
        : { failure: 'entry-not-found' },
  } as PackageReader
}

describe('ask-extensions', () => {
  it('hands the question and its upload over for the tenant the login acts for', async () => {
    const asked: unknown[] = []
    const answer = await handlers({
      ask: async (...given) => {
        asked.push(given)
        return { kind: 'said', text: 'done impact' }
      },
    })['ask-extensions'](call, ASK)
    expect(answer).toEqual({ outcome: 'succeeded', body: { text: 'done impact' } })
    expect(asked).toEqual([
      [
        { principal: 'alice', tenant: ALICE.tenantText },
        { command: 'impact', params: { kind: 'object', entries: [] }, upload: 'up-1' },
      ],
    ])
  })

  it('a refusal keeps its words; no answer, a throw and no one to ask have no basis', async () => {
    const refused = handlers({ ask: async () => ({ kind: 'refused', text: 'no' }) })
    expect(await refused['ask-extensions'](call, ASK)).toEqual({
      outcome: 'invalid',
      body: { text: 'no' },
    })
    for (const questions of [
      { ask: async () => ({ kind: 'unavailable' }) as const },
      { ask: () => Promise.reject(new Error('gone')) },
      undefined,
    ])
      expect(await handlers(questions)['ask-extensions'](call, ASK)).toEqual({
        outcome: 'basis-unavailable',
      })
  })
})

describe('read-package', () => {
  const long = new Uint8Array(PART + 3).fill(7)
  const from = reader({ 'plugin.json': new Uint8Array([1, 2]), 'big.js': long })
  const held = { package: async () => ({ kind: 'package', version: 'v1', from }) as const }
  const read = (more: object = {}) =>
    handlers(held)['read-package'](call, { ...READ, ...more } as never)

  it('lists the files, then gives one in parts that join to it', async () => {
    expect(await read()).toEqual({
      outcome: 'succeeded',
      body: {
        kind: 'files',
        version: 'v1',
        entries: [
          { path: 'plugin.json', bytes: 2, digest: 'd-plugin.json' },
          { path: 'big.js', bytes: PART + 3, digest: 'd-big.js' },
        ],
      },
    })
    expect(await read({ path: 'big.js' })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'part', part: long.slice(0, PART), next: PART },
    })
    expect(await read({ path: 'big.js', offset: PART })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'part', part: long.slice(PART), next: null },
    })
  })

  it('a file that is not there, or a place past its end, is not found', async () => {
    const missing = { outcome: 'not-found', body: {} }
    expect(await read({ path: 'other.js' })).toEqual(missing)
    expect(await read({ path: 'plugin.json', offset: 3 })).toEqual(missing)
    expect(await read({ path: 'plugin.json', offset: 2 })).toEqual({
      outcome: 'succeeded',
      body: { kind: 'part', part: new Uint8Array(), next: null },
    })
  })

  it('asks for the one that was named, and a file that cannot be opened has no basis', async () => {
    const asked: unknown[] = []
    const shut = { ...from, open: async () => ({ failure: 'gone' }) } as never
    const operations = handlers({
      package: async (_asker, named) => {
        asked.push(named)
        return { kind: 'package', version: 'v1', from: shut }
      },
    })
    const answer = await operations['read-package'](call, { ...READ, path: 'big.js' } as never)
    expect(answer).toEqual({ outcome: 'basis-unavailable' })
    expect(asked).toEqual([{ category: 'plugin', name: 'notes' }])
  })

  it('what is not held is refused in words; what cannot be read has no basis', async () => {
    const refusing = handlers({
      package: async () => ({ kind: 'refused', text: 'holds no plugin' }),
    })
    expect(await refusing['read-package'](call, READ as never)).toEqual({
      outcome: 'invalid',
      body: { text: 'holds no plugin' },
    })
    const broken = { ...from, manifest: async () => ({ failure: 'gone' }) } as never
    for (const questions of [
      { package: async () => ({ kind: 'unavailable' }) as const },
      { package: async () => ({ kind: 'package', version: 'v1', from: broken }) as const },
      { package: () => Promise.reject(new Error('gone')) },
      undefined,
    ])
      expect(await handlers(questions)['read-package'](call, READ as never)).toEqual({
        outcome: 'basis-unavailable',
      })
  })

  it('a login that may not act for the tenant asks nothing', async () => {
    for (const refused of ['denied', 'basis-unavailable'] as const) {
      const operations = handlers(held, { actingFor: async () => ({ refused }) })
      expect(await operations['read-package'](call, READ as never)).toEqual({ outcome: refused })
      expect(await operations['ask-extensions'](call, ASK)).toEqual({ outcome: refused })
    }
    const failing = handlers(held, { actingFor: () => Promise.reject(new Error('gone')) })
    expect(await failing['read-package'](call, READ as never)).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})
