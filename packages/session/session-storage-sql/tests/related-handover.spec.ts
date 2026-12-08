// The decisions of the handover of a create whose other end keeps a domain of its own, over a storage that only answers.
import type { ForkFacts, ForkPoint, SessionCommand } from '@omne-harness/session-contract'
import { operationId, sessionId } from '@omne-harness/session-contract/testing'
import type { DomainRef, JsonValue } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { encodeValue } from '../src/codec.ts'
import type { Context } from '../src/context.ts'
import { handOver, type Submit } from '../src/related-handover.ts'
import { TENANT_A, textOf } from './fixtures/app.ts'
import { childOf, epochOf } from './fixtures/forked.ts'

const T = textOf(TENANT_A)
const domainOf = (name: string): DomainRef => ({
  scope: { kind: 'tenant', tenant: T },
  transactionDomain: name,
})
const OWN = { text: T, domain: domainOf('session/own') }
const THERE = domainOf('session/parent')
const POINT: ForkPoint = { epoch: epochOf('parent'), upper: '3', position: '7' }
const BOUNDARY: ForkFacts = {
  rows: '5',
  next: 'assistant',
  current: true,
  running: false,
  floor: '1',
  tail: '9',
}
const RELATED = { parent: 'grandparent', depth: 2 }

type Answers = Readonly<{
  related?: Record<string, JsonValue> | 'unavailable'
  pages?: ReadonlyArray<Record<string, JsonValue>>
  stands?: boolean
  parentDomain?: DomainRef
  onDisk?: boolean
}>

function world(answers: Answers = {}) {
  const read: string[] = []
  const submitted: unknown[][] = []
  let page = 0
  const storage = {
    database: {},
    read: async (request: { handler: string; domain: DomainRef; requestKey: string }) => {
      read.push(`${request.handler}@${request.domain.transactionDomain}`)
      const output = (value: Record<string, JsonValue>) => ({
        kind: 'read' as const,
        requestKey: request.requestKey,
        output: value,
      })
      if (request.handler === 'session.work-version')
        return output(answers.stands === true ? { kind: 'version' } : { kind: 'absent' })
      if (request.handler === 'session.related') {
        if (answers.related === 'unavailable')
          return { kind: 'unavailable' as const, requestKey: request.requestKey, reason: 'gone' }
        return output(answers.related ?? { kind: 'related', related: encodeValue(RELATED) })
      }
      const pages = answers.pages ?? [{ kind: 'page', rows: [{ k: 'row' }], done: true, last: '1' }]
      const answer = pages[Math.min(page, pages.length - 1)] ?? {}
      page += 1
      return output(answer)
    },
  }
  const context = {
    options: {
      storage,
      domains: {
        resolve: async () => ({
          kind: 'ready',
          entry: { tenant: T, domain: domainOf('tenant/t') },
        }),
      },
      ownerDomains: {
        session: async () => ({ kind: 'ready', domain: answers.parentDomain ?? THERE }),
      },
      ...(answers.onDisk === undefined ? {} : { onDisk: async () => answers.onDisk }),
    },
  } as unknown as Context<unknown>
  const submit: Submit = async (_domain, rows) => {
    submitted.push([...rows])
    return true
  }
  return { context, submit, read, submitted }
}

const create = (creation: object): SessionCommand =>
  ({
    kind: 'create',
    input: {
      tenant: TENANT_A,
      session: sessionId('own'),
      operation: operationId('create-own'),
      creation,
    },
  }) as unknown as SessionCommand

const forking = (point: ForkPoint | null = POINT) => create(childOf('parent', point))
const withFork = (fork: ForkFacts | null, start: JsonValue | null = { at: 'start' }) => ({
  kind: 'related',
  related: encodeValue(RELATED),
  ...(fork === null ? {} : { fork: encodeValue(fork) }),
  ...(start === null ? {} : { start }),
})

describe('the handover of a create', () => {
  it('is nothing for a command that creates nothing, and for a session that stands alone', async () => {
    const w = world()
    expect(await handOver(w.context, { kind: 'archive' } as never, OWN, w.submit)).toEqual({
      ok: null,
    })
    expect(await handOver(w.context, create({}), OWN, w.submit)).toEqual({ ok: null })
    expect(w.read).toEqual([])
  })

  it('is nothing when one domain keeps both ends: nothing is read from it and nothing is copied', async () => {
    const w = world({ parentDomain: OWN.domain })
    expect(await handOver(w.context, forking(), OWN, w.submit)).toEqual({ ok: null })
    expect(w.read).toEqual([])
    expect(w.submitted).toEqual([])
  })

  it('carries the relation alone for a child that forks nothing, and copies no prefix', async () => {
    const w = world({ related: withFork(BOUNDARY) })
    const handed = await handOver(w.context, forking(null), OWN, w.submit)
    expect(handed).toEqual({
      ok: { there: { text: T, domain: THERE }, carried: { related: RELATED } },
    })
    expect(w.read).toEqual(['session.related@session/parent'])
    expect(w.submitted).toEqual([])
  })

  it('carries the relation alone when the other end says nothing of the fork', async () => {
    const w = world({ related: withFork(null) })
    const handed = await handOver(w.context, forking(), OWN, w.submit)
    expect(handed).toMatchObject({ ok: { carried: { related: RELATED } } })
    expect('fork' in (handed as { ok: { carried: object } }).ok.carried).toBe(false)
    expect(w.submitted).toEqual([])
  })

  it('carries the fork facts and the start, and copies the prefix, for a fork at a boundary', async () => {
    const w = world({ related: withFork(BOUNDARY) })
    const handed = await handOver(w.context, forking(), OWN, w.submit)
    expect(handed).toEqual({
      ok: {
        there: { text: T, domain: THERE },
        carried: { related: RELATED, fork: BOUNDARY, start: { at: 'start' } },
      },
    })
    expect(w.read).toEqual([
      'session.related@session/parent',
      'session.work-version@session/own',
      'session.fork-export@session/parent',
    ])
    expect(w.submitted).toEqual([[{ k: 'row' }]])
  })

  it('copies no prefix for a point that is no boundary, or a source that names no start', async () => {
    const midCall: ForkFacts = { ...BOUNDARY, next: 'tool', settled: false }
    for (const related of [withFork(midCall), withFork(BOUNDARY, null)]) {
      const w = world({ related })
      const handed = await handOver(w.context, forking(), OWN, w.submit)
      expect('ok' in handed && handed.ok?.carried.fork).toBeDefined()
      expect(w.read).toEqual(['session.related@session/parent'])
      expect(w.submitted).toEqual([])
    }
  })

  it('copies nothing again for a create asked again: its session stands with the prefix it took', async () => {
    const w = world({ related: withFork(BOUNDARY), stands: true })
    expect(await handOver(w.context, forking(), OWN, w.submit)).toMatchObject({
      ok: { carried: { fork: BOUNDARY } },
    })
    expect(w.submitted).toEqual([])
    expect(w.read).not.toContain('session.fork-export@session/parent')
  })

  it('fails, and hands nothing over, when the prefix cannot be read or cannot be written', async () => {
    const unread = world({ related: withFork(BOUNDARY), pages: [{ kind: 'gone' }] })
    expect(await handOver(unread.context, forking(), OWN, unread.submit)).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the prefix of the source of the fork is not readable',
      },
    })
    const unwritten = world({ related: withFork(BOUNDARY) })
    const refused: Submit = async () => false
    expect(await handOver(unwritten.context, forking(), OWN, refused)).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the prefix of the fork was not written to its session',
      },
    })
    const stuck = world({
      related: withFork(BOUNDARY),
      pages: [{ kind: 'page', rows: [], done: false, last: '0' }],
    })
    expect(await handOver(stuck.context, forking(), OWN, stuck.submit)).toMatchObject({
      failure: { diagnostic: 'the export of the prefix of the fork does not advance' },
    })
  })

  it('waits for the source to be on disk before a fork reads it, and not for a child that forks nothing', async () => {
    const w = world({ related: withFork(BOUNDARY), onDisk: false })
    expect(await handOver(w.context, forking(), OWN, w.submit)).toMatchObject({
      failure: { diagnostic: 'the source of the fork is not on disk yet' },
    })
    expect(w.read).toEqual([])
    expect(await handOver(w.context, forking(null), OWN, w.submit)).toMatchObject({
      ok: { carried: { related: RELATED } },
    })
  })

  it('answers an other end that is gone as absent, and one that cannot be read as unavailable', async () => {
    const absent = world({ related: { kind: 'absent' } })
    expect(await handOver(absent.context, forking(), OWN, absent.submit)).toMatchObject({
      ok: { carried: { related: null } },
    })
    expect(absent.submitted).toEqual([])
    const odd = world({ related: { kind: 'something else' } })
    expect(await handOver(odd.context, forking(), OWN, odd.submit)).toMatchObject({
      failure: { diagnostic: 'the other end of the relation is not readable' },
    })
    const away = world({ related: 'unavailable' })
    expect(await handOver(away.context, forking(), OWN, away.submit)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})
