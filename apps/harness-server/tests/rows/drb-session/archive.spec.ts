import { describe, expect, it } from 'vitest'
import type { Calling, Done, DrbServices, Outcome } from '@omne-harness/drb-contract'
import { refusal } from '@omne-harness/drb-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleAuthorSchema,
  ScheduleInstantSchema,
  ScheduleOwnerSchema,
  type ScheduleArchiveRequest,
} from '@omne-harness/schedule-contract'
import {
  archiveKeyOf,
  archiveTargetOf,
  drbArchiveCarrier,
  periodNameOf,
  type ArchiveAuthor,
} from '../../../src/rows/drb-session/archive.ts'
import { archiveAuthorOf, type SessionLife } from '../../../src/rows/drb-session/archive-author.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const TENANT_TEXT = (() => {
  const encoded = tenantCodec.encode(A)
  if (!encoded.ok) throw new Error('fixture tenant')
  return encoded.value
})()
const DRB = 'drb_00000001'
const TARGET = `${DRB}:成品库.write:daily.md`

function requestOf(
  over: Readonly<{ author?: unknown; owner?: unknown; targetRef?: string; identity?: string }> = {},
): ScheduleArchiveRequest {
  return {
    owner: ScheduleOwnerSchema.parse(
      over.owner ?? { kind: 'tenant', tenantId: TENANT_TEXT, ownerId: 'owner-1' },
    ),
    author: ScheduleAuthorSchema.parse(over.author ?? { kind: 'human', actorRef: 'person-1' }),
    target: { providerRef: 'drb', targetRef: over.targetRef ?? TARGET },
    result: {
      identity: over.identity ?? 'series-1@2026-12-01T09:00:00.000Z',
      dueAt: ScheduleInstantSchema.parse('2026-12-01T09:00:00.000Z'),
      reportRef: 'report-1',
      text: 'the replies of the morning',
    },
  }
}

describe('the target of an archive into a DRB', () => {
  it('reads <drb>:<member>.<operation>:<file name>, and says what is wrong with any other', () => {
    expect([
      archiveTargetOf(TARGET),
      archiveTargetOf(`${DRB}:outer/inner.write:a:b.md`),
      archiveTargetOf(`${DRB}:成品库.write`),
      archiveTargetOf(`drb-x:成品库.write:a.md`),
      archiveTargetOf(`${DRB}::a.md`),
      archiveTargetOf(`${DRB}:成品库.write:`),
      archiveTargetOf('daily.md'),
    ]).toEqual([
      { drb: DRB, operation: '成品库.write', name: 'daily.md' },
      { drb: DRB, operation: 'outer/inner.write:a', name: 'b.md' },
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not ${DRB}:成品库.write`,
      'an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not drb-x:成品库.write:a.md',
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not ${DRB}::a.md`,
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not ${DRB}:成品库.write:`,
      'an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not daily.md',
    ])
  })

  it('names each period its own file: the time it was due goes before the extension', () => {
    const due = '2026-12-01T09:00:00.000Z'
    expect([
      periodNameOf('daily.md', due),
      periodNameOf('reports/daily.tar.gz', due),
      periodNameOf('daily', due),
      periodNameOf('.daily', due),
      periodNameOf('daily.md', '2026-12-02T09:00:00.000Z'),
    ]).toEqual([
      'daily-20261201T090000Z.md',
      'reports/daily.tar-20261201T090000Z.gz',
      'daily-20261201T090000Z',
      '.daily-20261201T090000Z',
      'daily-20261202T090000Z.md',
    ])
  })

  it('asks the same keys for the same result into the same target, and other keys otherwise', () => {
    const identities = Array.from({ length: 50 }, (_, n) => `series-1@2026-12-${String(n)}`)
    const keys = new Set(identities.map(identity => archiveKeyOf(identity, TARGET, 0)))
    console.info(`distinct identities: ${String(new Set(identities).size)}`)
    expect([
      keys.size,
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, TARGET, 0),
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, TARGET, 1),
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, `${TARGET}x`, 0),
    ]).toEqual([50, true, false, false])
  })
})

type Doing = Parameters<DrbServices['operate']['do']>
const calling: Calling = async () => ({ kind: 'unknown', call: null })
const READY: ArchiveAuthor = {
  kind: 'ready',
  asker: { tenant: 'tenant' as never, principal: 'p' },
  by: { kind: 'person', principal: 'person-1' },
  calling,
}

/** A carrier over an operate that answers each `do` in turn, and what it was asked. */
function carrierOver(
  answers: readonly (Outcome<Done> | 'throws')[],
  author: ArchiveAuthor = READY,
) {
  const asked: Doing[] = []
  const authored: unknown[] = []
  const queue = [...answers]
  const operate = {
    async do(...args: Doing): Promise<Outcome<Done>> {
      asked.push(args)
      const next = queue.shift()
      if (next === undefined || next === 'throws') throw new Error('operate failed')
      return next
    },
  } as DrbServices['operate']
  const carrier = drbArchiveCarrier({
    operate: () => operate,
    authorOf: async (request, drb) => {
      authored.push([request.author, drb])
      return author
    },
  })
  return { carrier, asked, authored }
}

const made = (call: string | null, result: unknown, recalled = false): Outcome<Done> => ({
  kind: 'done',
  value: { call, result: result as never, recalled },
})

describe('the archive carrier of DRB', () => {
  it('does the operation of the member as the author, with the period file and the first key', async () => {
    const { carrier, asked, authored } = carrierOver([made('call-1', { text: 'written' })])
    expect(await carrier.archive(requestOf())).toEqual({
      kind: 'archived',
      ref: 'call-1',
      recalled: false,
    })
    expect([authored, asked]).toEqual([
      [[{ kind: 'human', actorRef: 'person-1' }, DRB]],
      [
        [
          READY.kind === 'ready' ? READY.asker : null,
          { kind: 'person', principal: 'person-1' },
          {
            drb: DRB,
            operation: '成品库.write',
            input: { path: 'daily-20261201T090000Z.md', text: 'the replies of the morning' },
            request: archiveKeyOf('series-1@2026-12-01T09:00:00.000Z', TARGET, 0),
          },
          calling,
        ],
      ],
    ])
  })

  it('takes the next key only when DRB says the call of a key was not made', async () => {
    const notMade: Outcome<Done> = {
      kind: 'refused',
      refusal: refusal('not-made', 'the call of this request was not made', 'use a new key'),
    }
    const { carrier, asked } = carrierOver([notMade, notMade, made('call-3', { text: 'ok' })])
    expect(await carrier.archive(requestOf())).toEqual({
      kind: 'archived',
      ref: 'call-3',
      recalled: false,
    })
    const identity = 'series-1@2026-12-01T09:00:00.000Z'
    expect(asked.map(each => each[2].request)).toEqual(
      [0, 1, 2].map(n => archiveKeyOf(identity, TARGET, n)),
    )
    const never = carrierOver(Array.from({ length: 8 }, () => notMade))
    expect([await never.carrier.archive(requestOf()), never.asked.length]).toEqual([
      { kind: 'unavailable', reason: 'no call was made in 8 tries' },
      8,
    ])
  })

  it('answers what DRB answered in the words of an archive', async () => {
    const released: Outcome<Done> = {
      kind: 'refused',
      refusal: refusal('released', 'this DRB was released', 'none'),
    }
    const answers = []
    for (const outcome of [
      released,
      { kind: 'basis-unavailable', reason: 'the DRB storage cannot be read now' },
      { kind: 'unknown' },
      'throws',
      made('call-1', { failed: 'failed', effect: 'none' }),
      made(null, { text: 'x' }),
      made('call-1', { state: 'settled', terminal: { kind: 'completed' } }, true),
      made('call-1', { state: 'settled', terminal: { kind: 'failed' } }, true),
      made('call-1', { state: 'running' }, true),
    ] as const)
      answers.push(await carrierOver([outcome]).carrier.archive(requestOf()))
    expect(answers).toEqual([
      { kind: 'blocked', reason: 'released: this DRB was released' },
      { kind: 'unavailable', reason: 'the DRB storage cannot be read now' },
      { kind: 'unknown', reason: 'DRB does not know what became of the operation' },
      { kind: 'unknown', reason: 'DRB did not answer' },
      { kind: 'failed', reason: 'the operation failed: failed' },
      { kind: 'unknown', reason: 'DRB names no call of this archive' },
      { kind: 'archived', ref: 'call-1', recalled: true },
      { kind: 'failed', reason: 'the operation ended failed' },
      { kind: 'unknown', reason: 'the call of this archive has not ended yet' },
    ])
  })

  it('does nothing for a target it cannot read, without DRB, or when the author cannot act', async () => {
    const bad = carrierOver([])
    const blocked = carrierOver([], { kind: 'blocked', reason: 'the session is archived' })
    const absent = drbArchiveCarrier({
      operate: () => undefined,
      authorOf: async () => READY,
    })
    expect([
      await bad.carrier.archive(requestOf({ targetRef: 'daily.md' })),
      await absent.archive(requestOf()),
      await blocked.carrier.archive(requestOf()),
      bad.authored.length + bad.asked.length + blocked.asked.length,
    ]).toEqual([
      {
        kind: 'blocked',
        reason:
          'an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not daily.md',
      },
      { kind: 'unavailable', reason: 'DRB is not there' },
      { kind: 'blocked', reason: 'the session is archived' },
      0,
    ])
  })
})

describe('as whom an archive is done', () => {
  const drbTenant = drbTenantOf(A)
  const calls: unknown[] = []
  const lives: unknown[] = []
  const authorOf = (life: SessionLife, issues = true) =>
    archiveAuthorOf({
      personCalls: () => (issues ? 'person-calls' : undefined),
      calls: {
        call: async (...args) => {
          calls.push(args)
          return { kind: 'unknown', call: null }
        },
      },
      sessionLife: async (tenant, session) => {
        lives.push([tenant, session])
        return life
      },
    })
  const AGENT = {
    kind: 'agent',
    actorRef: 'agent-1',
    originatingSessionRef: 'ses-1',
    originatingCallRef: 'call-0',
  }

  it('is the person who made it, or the agent while its session can act; the call goes to the tenant', async () => {
    const open = authorOf({ kind: 'open' })
    const person = await open(requestOf(), DRB as never)
    const agent = await open(requestOf({ author: AGENT }), DRB as never)
    const accepted = async () => undefined
    if (person.kind !== 'ready' || agent.kind !== 'ready') throw new Error('not ready')
    await person.calling({ tool: 'Files', command: 'write' }, { a: 1 }, accepted)
    await agent.calling({ tool: 'Files', command: 'write' }, {})
    const asker = { tenant: drbTenant, principal: 'person-calls' }
    expect([person.asker, person.by, agent.asker, agent.by, lives, calls]).toEqual([
      asker,
      { kind: 'person', principal: 'person-1' },
      asker,
      { kind: 'agent', principal: 'agent-1', consumer: 'ses-1' },
      [[A, 'ses-1']],
      [
        [asker, { tool: 'Files', command: 'write' }, { a: 1 }, { drb: DRB, accepted }],
        [asker, { tool: 'Files', command: 'write' }, {}, { drb: DRB }],
      ],
    ])
  })

  it('is no one for the system, for an archived session, or while no call can be issued', async () => {
    const archived: SessionLife = { kind: 'blocked', reason: 'the session ses-1 is archived' }
    expect([
      await authorOf({ kind: 'open' })(
        requestOf({ author: { kind: 'system', principalRef: 'sys' } }),
        DRB as never,
      ),
      await authorOf({ kind: 'open' })(
        requestOf({ owner: { kind: 'system', systemScopeRef: 'deployment' } }),
        DRB as never,
      ),
      await authorOf({ kind: 'open' })(
        requestOf({ owner: { kind: 'tenant', tenantId: 'not-a-tenant', ownerId: 'o' } }),
        DRB as never,
      ),
      await authorOf(archived)(requestOf({ author: AGENT }), DRB as never),
      await authorOf({ kind: 'open' }, false)(requestOf(), DRB as never),
    ]).toEqual([
      {
        kind: 'blocked',
        reason: 'a schedule the system made has no person or agent to archive as',
      },
      { kind: 'blocked', reason: 'a schedule of the system has no tenant to archive in' },
      { kind: 'blocked', reason: 'the owner of the schedule names no tenant' },
      archived,
      { kind: 'unavailable', reason: 'the call of a person cannot be made now' },
    ])
  })
})
