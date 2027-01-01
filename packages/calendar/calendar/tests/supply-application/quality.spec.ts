import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { calendarSeedPackSchema, instantSchema } from '@omne-harness/calendar-contract'
import { createCalendarSupplyApplication } from '../../src/supply-application/index.ts'
import { supplyDigest } from '../../src/supply-application/encoding.ts'
import { shippedCalendarSupplyPolicies } from '../../src/supply/index.ts'
import { context, intent, world } from './fixture.ts'

const healthInput = { calendarId: intent.calendarId, policyVersion: intent.policyVersion }

async function seededWorld() {
  const source = world()
  await source.app().refresh(context, intent)
  const pack = calendarSeedPackSchema.parse({
    format: 'omne.calendar-seed/1',
    releaseRef: 'quality-release',
    releaseDate: '2026-01-01',
    calendars: [
      {
        snapshot: source.current(),
        policyVersion: intent.policyVersion,
        policyHash: supplyDigest(
          shippedCalendarSupplyPolicies.find(policy => policy.calendarId === intent.calendarId),
        ),
        authorityCoverageEnd: '2026-12-31',
        materials: [...source.raw.values()].map(
          ({ rawHash, material: { content, ...metadata } }) => ({
            ...metadata,
            rawHash,
            contentBase64: Buffer.from(content).toString('base64'),
          }),
        ),
      },
    ],
  })
  const target = world()
  target.setSeed(pack)
  const input = {
    packRef: 'quality-pack',
    packHash: supplyDigest(pack),
    releaseRef: pack.releaseRef,
    operationKey: 'quality-seed',
  }
  return { target, pack, input }
}

describe('supply health evidence', () => {
  it('says since when the supply is failing: the earliest of what still fails', async () => {
    const w = world()
    const day = (n: number) => `2026-01-0${n}T00:00:00.000Z`
    const read = async () => {
      const result = await w.app().health(context, healthInput)
      if (result.kind !== 'ok') throw new Error('the health must be readable')
      return [result.value.supply, result.value.failingSince]
    }
    const probe = async (n: number, sourceId: string, fails: boolean) => {
      w.setTime(day(n))
      w.flags.adapterFails = fails
      await w.app().probe(context, { ...intent, operationKey: `probe-${n}`, sourceId })
    }
    const refresh = async (n: number, fails: boolean) => {
      w.setTime(day(n))
      w.flags.adapterFails = fails
      await w.app().refresh(context, { ...intent, operationKey: `refresh-on-${n}` })
    }
    expect((await read())[1]).toBeNull()
    await refresh(2, true)
    await probe(3, 'opm-federal-holidays-ics', true)
    await probe(4, 'federal-register-eo-feed', true)
    w.setTime(day(5))
    expect(await read()).toEqual(['failed', day(2)])
    await refresh(5, false)
    expect(await read()).toEqual(['failed', day(3)])
    await probe(6, 'opm-federal-holidays-ics', false)
    expect(await read()).toEqual(['failed', day(4)])
    await probe(7, 'federal-register-eo-feed', false)
    expect((await read())[1]).toBeNull()
  })
  it('keeps journal failure separate from readable published coverage', async () => {
    const w = world()
    await w.app().refresh(context, intent)
    const app = createCalendarSupplyApplication({
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async health() {
          return { kind: 'unavailable', reason: 'offline' }
        },
      },
    })
    expect(await app.health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: {
        queryAvailability: 'available',
        supply: 'unknown',
        horizon: 'warning',
        coverageEnd: '2026-12-31',
        reasons: ['Supply journal unavailable', 'Some source observations are unknown'],
      },
    })
  })
  it('requires every declared observation and a successful run before reporting healthy supply', async () => {
    const w = world()
    await w.app().refresh(context, intent)
    for (const adapter of w.deps.sourceAdapters) {
      expect(await w.app().health(context, healthInput)).toMatchObject({
        kind: 'ok',
        value: { supply: 'unknown' },
      })
      await w
        .app()
        .probe(context, { ...intent, sourceId: adapter.sourceId, operationKey: adapter.sourceId })
    }
    expect(await w.app().health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: { supply: 'ok', reasons: [] },
    })
    const standing = await w.deps.journal.health({
      systemScopeRef: 'test-scope',
      calendarId: intent.calendarId,
    })
    if (standing.kind !== 'ok') throw new Error('Missing health fixture')
    const app = createCalendarSupplyApplication({
      ...w.deps,
      journal: {
        ...w.deps.journal,
        async health() {
          return { kind: 'ok', value: { ...standing.value, lastSuccess: null } }
        },
      },
    })
    expect(await app.health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: { supply: 'unknown' },
    })
  })
  it('reports failed source ahead of pending work without erasing available old data', async () => {
    const w = world()
    w.flags.journalFails = true
    await w.app().refresh(context, intent)
    expect(await w.app().health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: { supply: 'pending', pendingRuns: 1 },
    })
    w.flags.adapterFails = true
    await w.app().probe(context, {
      ...intent,
      sourceId: 'federal-register-eo-feed',
      operationKey: 'failed-probe',
    })
    expect(await w.app().health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: {
        supply: 'failed',
        pendingRuns: 1,
        consecutiveFailures: 0,
        queryAvailability: 'available',
      },
    })
  })
})

describe('a refresh that had the official schedule and did not adopt it', () => {
  const OFFICIAL = 'opm-federal-holidays-ics'
  const FEED = 'federal-register-eo-feed'
  const RULES = 'usc-6103-computed-rules'
  type Given = Readonly<{
    away?: readonly string[]
    unreadable?: string
    answers?: string
    notStored?: boolean
    probing?: string
  }>

  /** One refresh where these sources are away, this one cannot be read, or the store refuses what was made of them. */
  async function after({ away = [], unreadable, answers = '{', notStored, probing }: Given) {
    const w = world()
    const app = createCalendarSupplyApplication({
      ...w.deps,
      sourceAdapters: w.deps.sourceAdapters.map(adapter => ({
        ...adapter,
        async acquire(...given: Parameters<typeof adapter.acquire>) {
          if (away.includes(adapter.sourceId)) throw new Error('HTTP 403')
          const acquired = await adapter.acquire(...given)
          return acquired.kind === 'acquired' && adapter.sourceId === unreadable
            ? {
                ...acquired,
                material: { ...acquired.material, content: new TextEncoder().encode(answers) },
              }
            : acquired
        },
      })),
      ...(notStored && {
        persistence: {
          ...w.deps.persistence,
          commitDisposition: async () => ({
            kind: 'rejected' as const,
            reason: 'generationConflict' as const,
            message: 'injected',
          }),
        },
      }),
    })
    await app.refresh(context, intent)
    if (probing !== undefined) {
      w.flags.adapterFails = true
      await w.app().probe(context, { ...intent, sourceId: probing, operationKey: 'probe' })
    }
    const [completed] = w.completions.values()
    const health = await app.health(context, healthInput)
    if (health.kind !== 'ok') throw new Error(health.error.code)
    const came = completed?.kind === 'recorded' ? completed.disposition : completed?.kind
    return { came, health: health.value }
  }

  it.each([
    ['another source is away, so it cannot be checked', { away: [FEED] }, 'withheld'],
    ['what it is made of cannot be read', { unreadable: RULES }, 'rejected'],
    ['the store refused it', { notStored: true }, 'refused'],
    ['another source cannot be reached now', { away: [FEED], probing: FEED }, 'withheld'],
  ] as const)('is told so, not as one that cannot be had: %s', async (_why, given, outcome) => {
    const { came, health } = await after(given)
    expect(came).toBe(outcome)
    expect(health).toMatchObject({ supply: 'failed', lacks: 'adoption' })
  })

  it.each([
    ['the official source was away', { away: [OFFICIAL] }, 'withheld'],
    ['the official source answered what cannot be read', { unreadable: OFFICIAL }, 'rejected'],
    [
      'the official source answered a page that blocks',
      { unreadable: OFFICIAL, answers: '<html><body>Access denied</body></html>' },
      'rejected',
    ],
    ['every source was away', { away: [OFFICIAL, FEED, RULES] }, 'rejected'],
    ['the official source cannot be reached now', { away: [FEED], probing: OFFICIAL }, 'withheld'],
  ] as const)('reads as one that cannot be had: %s', async (_why, given, outcome) => {
    const { came, health } = await after(given)
    expect(came).toBe(outcome)
    expect(health.supply).toBe('failed')
    expect('lacks' in health).toBe(false)
  })
})

describe('a source that cannot be reached, with no update that failed', () => {
  const probed = async (sources: Readonly<Record<string, boolean>>) => {
    const w = world()
    await w.app().refresh(context, intent)
    for (const [sourceId, fails] of Object.entries(sources)) {
      w.flags.adapterFails = fails
      await w.app().probe(context, { ...intent, sourceId, operationKey: `probe-${sourceId}` })
    }
    const health = await w.app().health(context, healthInput)
    if (health.kind !== 'ok') throw new Error(health.error.code)
    expect(health.value).toMatchObject({ supply: 'failed', consecutiveFailures: 0 })
    return health.value.lacks
  }
  const OFFICIAL = 'opm-federal-holidays-ics'
  const FEED = 'federal-register-eo-feed'

  it('is told as another source while the official one was reached', async () => {
    expect(await probed({ [OFFICIAL]: false, [FEED]: true })).toBe('other-source')
  })
  it('reads as the official schedule lacking while that one fails, or was not looked at', async () => {
    expect(await probed({ [OFFICIAL]: true, [FEED]: false })).toBeUndefined()
    expect(await probed({ [FEED]: true })).toBeUndefined()
  })
})

describe('supply material and observation boundaries', () => {
  it('replays a recorded probe without consulting a changed adapter or advancing its due date', async () => {
    const w = world()
    const input = {
      ...intent,
      sourceId: 'federal-register-eo-feed',
      operationKey: 'recorded-probe',
    }
    const first = await w.app().probe(context, input)
    w.flags.adapterFails = true
    w.setTime('2026-02-01T00:00:00.000Z')
    expect(await w.app().probe(context, input)).toEqual(first)
    expect(w.calls.probe).toBe(1)
    expect(await w.app().health(context, healthInput)).toMatchObject({
      kind: 'ok',
      value: {
        sources: [
          {
            consecutiveFailures: 0,
            lastSuccess: '2026-01-01T00:00:00.000Z',
            nextDue: '2026-01-02T00:00:00.000Z',
          },
        ],
      },
    })
  })
  it.each(['sourceId', 'observedAt'] as const)(
    'records an incoherent probe %s as failed at the requested identity',
    async field => {
      const w = world()
      const adapter = w.deps.sourceAdapters[0]
      if (!adapter) throw new Error('Missing adapter')
      const app = createCalendarSupplyApplication({
        ...w.deps,
        sourceAdapters: [
          {
            ...adapter,
            async probe(input) {
              return {
                ...(await adapter.probe(input)),
                [field]:
                  field === 'sourceId'
                    ? 'another-source'
                    : instantSchema.parse('2025-01-01T00:00:00.000Z'),
              }
            },
          },
        ],
      })
      expect(await app.probe(context, { ...intent, sourceId: adapter.sourceId })).toMatchObject({
        kind: 'ok',
        value: {
          sourceId: adapter.sourceId,
          consecutiveFailures: 1,
          lastSuccess: null,
          observation: {
            sourceId: adapter.sourceId,
            observedAt: '2026-01-01T00:00:00.000Z',
            kind: 'failed',
            reason: 'Error: Probe source/time mismatch',
          },
        },
      })
      expect(w.calls.commit).toBe(0)
    },
  )
  it.each([
    'rawHash',
    'sourceId',
    'lineageRef',
    'acquiredAt',
    'authorityRef',
    'knowledgeAsOf',
  ] as const)(
    'refuses mismatched current material %s before acquiring a replacement',
    async field => {
      const w = world()
      await w.app().refresh(context, intent)
      const previous = w.current()
      const reads = w.deps.materials.read
      w.deps.materials.read = async input => {
        const result = await reads(input)
        if (result.kind !== 'ok' || !result.value) return result
        return {
          kind: 'ok',
          value:
            field === 'rawHash'
              ? { ...result.value, rawHash: '0'.repeat(64) }
              : {
                  ...result.value,
                  material: {
                    ...result.value.material,
                    [field]:
                      field.endsWith('At') || field === 'knowledgeAsOf'
                        ? instantSchema.parse('2024-01-01T00:00:00.000Z')
                        : 'different',
                  },
                },
        }
      }
      expect(
        await w.app().refresh(context, { ...intent, operationKey: 'after-corruption' }),
      ).toMatchObject({
        kind: 'error',
        error: {
          code: 'provider_failure',
          message: 'Error: Current provenance unavailable or inconsistent',
        },
      })
      expect(w.calls.acquire).toBe(3)
      expect(w.calls.commit).toBe(1)
      expect(w.current()).toEqual(previous)
    },
  )
  it('rejects material that cannot be read back with its original bytes', async () => {
    const w = world()
    const read = w.deps.materials.read
    w.deps.materials.read = async input => {
      const result = await read(input)
      return result.kind === 'ok' && result.value
        ? {
            kind: 'ok',
            value: {
              ...result.value,
              material: { ...result.value.material, content: new TextEncoder().encode('{}') },
            },
          }
        : result
    }
    expect(await w.app().refresh(context, intent)).toMatchObject({
      kind: 'ok',
      value: { kind: 'recorded', receipt: { disposition: 'rejected' } },
    })
    expect([...w.runs.values()][0]?.command.candidate.sources).toEqual([])
    expect([...w.runs.values()][0]?.command.candidate.reasons).toContain(
      'source.unavailable:unknown:blocker:usc-6103-computed-rules: Error: Preserved source cannot be read back',
    )
    expect(w.current()).toBeNull()
  })
})

describe('seed validation and original intent', () => {
  it('withholds a valid seed when the known authority horizon cannot be read', async () => {
    const { target, input } = await seededWorld()
    await target.app().refresh(context, intent)
    const before = target.current()
    target.deps.journal.health = async () => ({ kind: 'unknown', reason: 'lost journal response' })
    expect(await target.app().importSeed(context, input)).toMatchObject({
      kind: 'ok',
      value: { results: [{ outcome: { kind: 'recorded', receipt: { disposition: 'withheld' } } }] },
    })
    expect([...target.runs.values()].at(-1)?.command.candidate.reasons).toContain(
      'seed.authorityHorizon:unknown:blocker:Cannot inspect known authority horizon',
    )
    expect(target.current()).toEqual(before)
    expect(target.calls.acquire).toBe(3)
  })
  it('rejects invalid seed content ahead of unknown authority evidence', async () => {
    const { target, pack, input } = await seededWorld()
    target.setSeed(
      calendarSeedPackSchema.parse({
        ...pack,
        calendars: pack.calendars.map(entry => ({
          ...entry,
          snapshot: { ...entry.snapshot, knowledgeAsOf: '2025-12-02T00:00:00.000Z' },
        })),
      }),
    )
    target.deps.journal.health = async () => ({ kind: 'unknown', reason: 'lost response' })
    expect(await target.app().importSeed(context, input)).toMatchObject({
      kind: 'ok',
      value: { results: [{ outcome: { kind: 'recorded', receipt: { disposition: 'rejected' } } }] },
    })
    const reasons = [...target.runs.values()][0]?.command.candidate.reasons
    expect(reasons).toContain(
      'seed.authorityHorizon:unknown:blocker:Cannot inspect known authority horizon',
    )
    expect(reasons).toContain(
      'seed.contentMismatch:failed:blocker:Seed snapshot does not match its raw source material and knowledge metadata',
    )
    expect(target.current()).toBeNull()
  })
  it.each([
    {
      reason: 'same content',
      start: '2025-01-01',
      end: '2026-12-31',
      knowledge: '2025-12-01T00:00:00.000Z',
    },
    {
      reason: 'newer knowledge',
      start: '2026-01-01',
      end: '2026-12-31',
      knowledge: '2025-12-02T00:00:00.000Z',
    },
    {
      reason: 'earlier coverage start',
      start: '2024-01-01',
      end: '2026-12-31',
      knowledge: '2025-12-01T00:00:00.000Z',
    },
    {
      reason: 'later coverage end',
      start: '2025-01-01',
      end: '2027-12-31',
      knowledge: '2025-12-01T00:00:00.000Z',
    },
  ])(
    'keeps the current publication for $reason independently',
    async ({ start, end, knowledge }) => {
      const { target, input } = await seededWorld()
      target.deps.materials.preserve = async material => {
        const rawHash = createHash('sha256').update(material.content).digest('hex')
        const reference = `material:${supplyDigest({ rawHash, knowledgeAsOf: material.knowledgeAsOf })}`
        const value = { material, rawHash, reference }
        target.raw.set(reference, value)
        return { kind: 'ok', value }
      }
      const app = createCalendarSupplyApplication({
        ...target.deps,
        ids: { versionId: () => 'existing-current' },
        sourceAdapters: target.deps.sourceAdapters.map(adapter => ({
          ...adapter,
          async acquire(request, options) {
            const result = await adapter.acquire(request, options)
            if (result.kind !== 'acquired') return result
            return {
              ...result,
              material: {
                ...result.material,
                knowledgeAsOf: instantSchema.parse(knowledge),
                content:
                  adapter.sourceId === 'usc-6103-computed-rules'
                    ? new TextEncoder().encode(JSON.stringify({ start, end }))
                    : result.material.content,
              },
            }
          },
        })),
      })
      expect(await app.refresh(context, intent)).toMatchObject({
        kind: 'ok',
        value: { kind: 'recorded', receipt: { disposition: 'published' } },
      })
      const before = target.current()
      expect(await target.app().importSeed(context, input)).toMatchObject({
        kind: 'ok',
        value: {
          results: [{ outcome: { kind: 'recorded', receipt: { disposition: 'noChange' } } }],
        },
      })
      expect(target.current()).toEqual(before)
      expect(target.calls.acquire).toBe(3)
    },
  )
  it('rejects recutting an existing seed version even with unchanged date content', async () => {
    const { target, pack, input } = await seededWorld()
    await target.app().importSeed(context, input)
    const previous = target.current()
    const altered = calendarSeedPackSchema.parse({
      ...pack,
      calendars: pack.calendars.map(entry => ({
        ...entry,
        snapshot: { ...entry.snapshot, synthesizedAt: '2026-01-02T00:00:00.000Z' },
      })),
    })
    target.setSeed(altered)
    expect(
      await target
        .app()
        .importSeed(context, { ...input, operationKey: 'recut', packHash: supplyDigest(altered) }),
    ).toMatchObject({
      kind: 'ok',
      value: { results: [{ outcome: { kind: 'recorded', receipt: { disposition: 'rejected' } } }] },
    })
    expect([...target.runs.values()].at(-1)?.command.candidate.reasons).toContain(
      'seed.versionConflict:failed:blocker:Existing seed version cannot be recut',
    )
    expect(target.current()).toEqual(previous)
  })
  it('rejects a seed whose snapshot knowledge does not match its raw material', async () => {
    const { target, pack, input } = await seededWorld()
    target.setSeed(
      calendarSeedPackSchema.parse({
        ...pack,
        calendars: pack.calendars.map(entry => ({
          ...entry,
          snapshot: { ...entry.snapshot, knowledgeAsOf: '2025-12-02T00:00:00.000Z' },
        })),
      }),
    )
    expect(await target.app().importSeed(context, input)).toMatchObject({
      kind: 'ok',
      value: { results: [{ outcome: { kind: 'recorded', receipt: { disposition: 'rejected' } } }] },
    })
    expect([...target.runs.values()][0]?.command.candidate.reasons).toContain(
      'seed.contentMismatch:failed:blocker:Seed snapshot does not match its raw source material and knowledge metadata',
    )
    expect(target.current()).toBeNull()
  })
  it('rejects changed seed bytes before preparing a durable intent', async () => {
    const { target, pack, input } = await seededWorld()
    target.setSeed(
      calendarSeedPackSchema.parse({
        ...pack,
        calendars: pack.calendars.map(entry => ({
          ...entry,
          materials: entry.materials.map(material => ({ ...material, rawHash: '0'.repeat(64) })),
        })),
      }),
    )
    expect(await target.app().importSeed(context, input)).toMatchObject({
      kind: 'ok',
      value: {
        results: [
          {
            outcome: {
              kind: 'rejected',
              reason: 'invalid',
              message: 'Seed raw material digest mismatch',
            },
          },
        ],
      },
    })
    expect(target.runs.size).toBe(0)
    expect(target.raw.size).toBe(0)
    expect(target.calls.commit).toBe(0)
  })
})

describe('reaction ownership and incomplete handoff', () => {
  it.each(['systemScopeRef', 'calendarId'] as const)(
    'refuses a reaction whose prepared owner has a different %s',
    async field => {
      const w = world()
      await w.app().refresh(context, intent)
      const find = w.deps.journal.findRun
      w.deps.journal.findRun = async input => {
        const run = await find(input)
        if (run.kind !== 'ok' || !run.value) return run
        const moved = <T extends { command: { address: object } }>(item: T): T => ({
          ...item,
          command: {
            ...item.command,
            address: { ...item.command.address, [field]: 'other-owner' },
          },
        })
        const value = run.value
        return {
          kind: 'ok',
          value:
            value.state === 'pending'
              ? { state: 'pending', run: moved(value.run) }
              : { state: 'completed', run: moved(value.run) },
        }
      }
      expect(
        await w.app().deliverReactions(context, { limit: 10, acknowledgementKey: 'mismatch' }),
      ).toMatchObject({
        kind: 'error',
        error: { code: 'provider_failure', message: 'Reaction ownership mismatch' },
      })
      expect(w.calls).toMatchObject({ handoff: 0, ack: 0, commit: 1 })
      expect(w.pending.size).toBe(1)
    },
  )
  it.each(['throw', 'blank', 'journal'] as const)(
    'keeps a reaction pending after %s prevents durable acknowledgement',
    async failure => {
      const w = world()
      await w.app().refresh(context, intent)
      const app = createCalendarSupplyApplication({
        ...w.deps,
        reactionSink: {
          async handoff() {
            if (failure === 'throw') throw new Error('sink offline')
            return { kind: 'accepted', handoffRef: failure === 'blank' ? ' ' : 'accepted-handoff' }
          },
        },
        journal: {
          ...w.deps.journal,
          async prepareAcknowledgement() {
            return { kind: 'unknown', reason: 'lost response' }
          },
        },
      })
      const reasons = {
        throw: 'Error: sink offline',
        blank: 'Missing handoff receipt',
        journal: 'Acknowledgement unknown',
      }
      expect(
        await app.deliverReactions(context, { limit: 10, acknowledgementKey: 'incomplete' }),
      ).toMatchObject({
        kind: 'ok',
        value: [{ outcome: { kind: 'pending', reason: reasons[failure] } }],
      })
      expect(w.calls).toMatchObject({ ack: 0, commit: 1 })
      expect(w.pending.size).toBe(1)
    },
  )
})
