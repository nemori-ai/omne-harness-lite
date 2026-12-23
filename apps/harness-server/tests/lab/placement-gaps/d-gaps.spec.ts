// @module-tag slow
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  PLACES,
  place,
  startLabDaemon,
  underBoth,
  until,
  type LabDaemon,
  type Placed,
} from '../../support/lab-placement.ts'
import { entriesOf, pageLimit, readWholeHistory, tenantOf } from '../../support/protocol-clients.ts'
import {
  canvasOf,
  drbsOf,
  fastRoundOf,
  labDistribution,
  mediaOf,
  notificationsOf,
  selectMediaLoop,
  sendTextInput,
  sendVoiceInput,
  startTranscribeDouble,
  tryUntil,
  uploadWav,
  type TranscribeDouble,
} from './d-support.ts'

const SUBSCRIBE_WORDS = 'subscribe-selected-drb-now'
const UNSUBSCRIBE_WORDS = 'unsubscribe-selected-drb-now'

const SCRIPT = {
  steps: [
    {
      when: { has: [SUBSCRIBE_WORDS], lacks: ['call_drb_sub'] },
      call: [{ id: 'call_drb_sub', tool: 'DRB', arguments: { command: 'subscribe', params: {} } }],
    },
    {
      when: { has: [SUBSCRIBE_WORDS, 'call_drb_sub'], lacks: [UNSUBSCRIBE_WORDS] },
      say: 'subscribed',
    },
    {
      when: { has: [UNSUBSCRIBE_WORDS], lacks: ['call_drb_unsub'] },
      call: [
        { id: 'call_drb_unsub', tool: 'DRB', arguments: { command: 'unsubscribe', params: {} } },
      ],
    },
    { when: { has: [UNSUBSCRIBE_WORDS, 'call_drb_unsub'] }, say: 'unsubscribed' },
    { when: { has: ['plain-ping'] }, say: 'pong' },
  ],
}

async function k1_10_mediaWatchAcrossWorkers(
  transcribe: TranscribeDouble,
  world: Placed,
): Promise<unknown> {
  const tag = `k1-10-${world.placement}`
  const gate = transcribe.hold(tag)
  const ref = await uploadWav(world, `up-${tag}`, tag)
  await selectMediaLoop(world, world.first, `m-k110-${world.placement}`, [ref])
  const media = mediaOf(world)
  const tenant = tenantOf(world.tenant)
  const stop = new AbortController()
  const frames: unknown[] = []
  const ready = Promise.withResolvers<void>()
  const watching = (async () => {
    const stream = media.observe['observe-media']({ tenant, ref }, { signal: stop.signal })
    const initial = await stream.next()
    ready.resolve()
    if (initial.done === true) return
    for (;;) {
      const next = await stream.next()
      if (next.done === true) return
      frames.push(next.value)
    }
  })()
  try {
    await ready.promise
    await tryUntil(() => frames.length > 0, 1200)
    frames.length = 0
    const running = fastRoundOf(world, world.first, `in-${tag}`, 'go-k1-10')
    await until(() => gate.arrived() === 1, `transcribe arrival for ${tag}`)
    const waitMs = world.placement === 'together' ? 5000 : 1800
    const sawStartFrame = await tryUntil(() => frames.length > 0, waitMs)
    const started = sawStartFrame ? await media['describe-media']({ tenant, ref }) : undefined
    const sawStart = started?.outcome === 'succeeded' && started.body.preprocess.kind === 'running'
    frames.length = 0
    gate.release(500, 'upstream down')
    await running
    const sawFailFrame = await tryUntil(() => frames.length > 0, waitMs)
    const failed = sawFailFrame ? await media['describe-media']({ tenant, ref }) : undefined
    const sawFail =
      failed?.outcome === 'succeeded' &&
      failed.body.preprocess.kind === 'failed' &&
      failed.body.preprocess.reason === 'engine-unavailable'
    return { sawStart, sawFail }
  } finally {
    gate.release(500, 'cleanup')
    stop.abort()
    await watching.catch(() => undefined)
  }
}

async function k3_10_describeRunningConversion(
  transcribe: TranscribeDouble,
  world: Placed,
): Promise<unknown> {
  const tag = `k3-10-${world.placement}`
  const gate = transcribe.hold(tag)
  const ref = await uploadWav(world, `up-${tag}`, tag)
  await selectMediaLoop(world, world.first, `m-k310-${world.placement}`, [ref])
  const runningRound = fastRoundOf(world, world.first, `in-${tag}`, 'go-k3-10')
  try {
    await until(() => gate.arrived() === 1, `transcribe request for ${tag}`)
    const described = await mediaOf(world)['describe-media']({
      tenant: tenantOf(world.tenant),
      ref,
    })
    if (described.outcome !== 'succeeded')
      throw new Error(`describe-media: ${JSON.stringify(described)}`)
    return { preprocess: described.body.preprocess }
  } finally {
    gate.release(200, 'hello from k3-10')
    await runningRound
  }
}

async function k4_2_singleConversionAcrossWorkers(
  transcribe: TranscribeDouble,
  world: Placed,
): Promise<unknown> {
  const tag = `k4-2-${world.placement}`
  const gate = transcribe.hold(tag)
  const ref = await uploadWav(world, `up-${tag}`, tag)
  await selectMediaLoop(world, world.first, `m-k42-${world.placement}`, [ref])
  const preparing = mediaOf(world)['prepare-media']({
    tenant: tenantOf(world.tenant),
    ref,
  })
  await until(() => gate.arrived() >= 1, `first conversion for ${tag}`)
  const clients = world.clients()
  await sendTextInput(world, world.first, `in-${tag}`, 'go-k4-2')
  await until(
    async () =>
      entriesOf(await readWholeHistory(clients, world.tenant, world.first)).some(
        e => e.kind === 'run.started',
      ),
    `run.started for ${tag}`,
  )
  await tryUntil(() => gate.arrived() >= 2, 1800)
  gate.release(200, 'converted once')
  const prepared = await preparing
  await until(
    async () =>
      entriesOf(await readWholeHistory(clients, world.tenant, world.first)).some(
        e => e.kind === 'run.terminal',
      ),
    `run.terminal for ${tag}`,
  )
  return {
    prepareOutcome: prepared.outcome,
    upstreamCalls: transcribe.calls(tag),
  }
}

async function k4_3_drbReachSerialAcrossWorkers(world: Placed): Promise<unknown> {
  const drbs = drbsOf(world)
  const tenant = tenantOf(world.tenant)
  const sessionSlot = PLACES[world.placement].first
  const madeIds: string[] = []
  for (let i = 0; i < 12; i += 1) {
    const made = await drbs.create({
      tenant,
      title: `reach-${String(i)}`,
      purpose: 'test reach concurrency',
      scope: '',
      members: [],
      request: `req-reach-${String(i)}`,
    })
    if (made.outcome !== 'succeeded') throw new Error(`drb create: ${JSON.stringify(made)}`)
    madeIds.push(made.body.drb.id)
  }
  const targetDrb = madeIds[0]!
  const triggerDrb = madeIds[11]!
  let expectedRev = 1

  for (let wave = 0; wave < 3; wave += 1) {
    await new Promise(done => setTimeout(done, 1300))

    const startedAt = Date.now()
    const adjusted = await drbs.adjust({
      tenant,
      drb: triggerDrb,
      expected: expectedRev,
      change: { purpose: `wave-${String(wave)}` },
    })
    if (adjusted.outcome !== 'succeeded') throw new Error(`drb adjust: ${JSON.stringify(adjusted)}`)
    expectedRev = adjusted.body.drb.definition.revision
    const secondRound = fastRoundOf(world, world.second, `k43-busy-${String(wave)}`, 'plain-ping')

    const waitBeforeCreate = Math.max(0, 760 - (Date.now() - startedAt))
    await new Promise(done => setTimeout(done, waitBeforeCreate))
    const sessions: string[] = []
    for (let s = 0; s < 3; s += 1) {
      const created = await world.clients(sessionSlot).session['create-session']({
        createCallId: `k43-s-${String(wave)}-${String(s)}`,
        definition: 'coding',
        purpose: 'drb reach wave',
      })
      if (created.outcome !== 'succeeded') throw new Error(`create-session: ${created.outcome}`)
      sessions.push(created.body.session)
    }

    const waitBeforeFire = Math.max(0, 965 - (Date.now() - startedAt))
    await new Promise(done => setTimeout(done, waitBeforeFire))
    for (let s = 0; s < sessions.length; s += 1) {
      void drbs.use({
        tenant,
        drb: targetDrb,
        session: sessions[s]!,
        controlId: `use-${String(wave)}-${String(s)}`,
      })
      await new Promise(done => setTimeout(done, 25))
    }
    await secondRound
    await new Promise(done => setTimeout(done, 450))

    const histNow = await drbs.history({
      tenant,
      drb: targetDrb,
      after: 0,
      limit: pageLimit(100),
      kinds: ['used'],
    })
    if (histNow.outcome !== 'succeeded') throw new Error(`drb history: ${JSON.stringify(histNow)}`)
    const counts = new Map<string, number>()
    for (const entry of histNow.body.entries) {
      if (entry.what.kind !== 'used') continue
      counts.set(entry.what.consumer, (counts.get(entry.what.consumer) ?? 0) + 1)
    }
    if ([...counts.values()].some(count => count > 1)) {
      return { duplicateUsedForSameSession: true }
    }
  }

  return { duplicateUsedForSameSession: false }
}

async function k4_8_drbSubscriptionSettleAcrossWorkers(world: Placed): Promise<unknown> {
  const tenant = tenantOf(world.tenant)
  const canvas = canvasOf(world)
  const drbs = drbsOf(world)
  const notifications = notificationsOf(world)
  const pileIds = Array.from({ length: 60 }, (_, i) => `pile-uf6-${String(i)}`)
  // A pile goes when its last item leaves, and a reference is on the canvas once: one medium for each pile.
  for (let i = 0; i < pileIds.length; i += 1) {
    const tag = `uf6-${world.placement}-${String(i)}`
    const ref = await uploadWav(world, `up-${tag}`, tag)
    const refText = JSON.stringify({
      storage: ref.storage,
      key: ref.key,
      mediaType: ref.mediaType,
      bytes: ref.bytes,
      digest: ref.digest,
    })
    const placed = await canvas.place({
      tenant,
      canvas: 'main',
      reference: { kind: 'media.object', ref: refText },
    })
    if (placed.outcome !== 'succeeded') throw new Error(`canvas place: ${placed.outcome}`)
    const madePile = await canvas.pile({
      tenant,
      canvas: 'main',
      pile: pileIds[i]!,
      items: [placed.body.item.id],
    })
    if (madePile.outcome !== 'succeeded') throw new Error(`canvas pile: ${madePile.outcome}`)
  }

  const created = await drbs.create({
    tenant,
    title: 'uf6-parent',
    purpose: 'subscription settle interleaving',
    scope: '',
    members: [],
    request: 'uf6-parent-create',
  })
  if (created.outcome !== 'succeeded') throw new Error(`drb create: ${created.outcome}`)
  const drbId = created.body.drb.id

  const used = await drbs.use({
    tenant,
    drb: drbId,
    session: world.first,
    controlId: 'uf6-use-1',
  })
  if (used.outcome !== 'succeeded') throw new Error(`drb use: ${used.outcome}`)

  await fastRoundOf(world, world.first, 'in-uf6-sub', SUBSCRIBE_WORDS)

  const adjusted = await drbs.adjust({
    tenant,
    drb: drbId,
    expected: 1,
    change: {
      add: pileIds.map((pile, i) => ({
        ref: { kind: 'canvas.pile', identity: pile },
        role: { name: `role-${String(i)}`, purpose: 'pile watch' },
      })),
    },
  })
  if (adjusted.outcome !== 'succeeded') throw new Error(`drb adjust: ${JSON.stringify(adjusted)}`)

  await fastRoundOf(world, world.first, 'in-uf6-unsub', UNSUBSCRIBE_WORDS)

  const listed = await notifications['list-tenant-subscriptions']({ tenant })
  if (listed.outcome !== 'succeeded')
    throw new Error(`list-tenant-subscriptions: ${listed.outcome}`)
  const active = listed.body.subscriptions.filter(
    sub =>
      sub.recipient.kind === 'agent' &&
      sub.recipient.ref === world.first &&
      sub.level !== 'off' &&
      !sub.expired,
  )
  return { hasForgottenSubscriptionsAfterUnsubscribe: active.length > 0 }
}

async function k5_4a_transcribeConcurrencyAcrossWorkers(
  transcribe: TranscribeDouble,
  world: Placed,
): Promise<unknown> {
  const prefix = `k5-4a-${world.placement}-`
  const gate = transcribe.hold(prefix)
  const refs = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      uploadWav(world, `up-${prefix}${String(i)}`, `${prefix}${String(i)}`),
    ),
  )
  await selectMediaLoop(world, world.first, `m-k54a-1-${world.placement}`, [refs[3]!])
  await selectMediaLoop(world, world.second, `m-k54a-2-${world.placement}`, [refs[4]!])
  const media = mediaOf(world)
  const tenant = tenantOf(world.tenant)
  const tasks = [
    media['prepare-media']({ tenant, ref: refs[0]! }),
    media['prepare-media']({ tenant, ref: refs[1]! }),
    media['prepare-media']({ tenant, ref: refs[2]! }),
    fastRoundOf(world, world.first, `in-${prefix}first`, 'go-k54a-first'),
    fastRoundOf(world, world.second, `in-${prefix}second`, 'go-k54a-second'),
  ]
  try {
    await until(() => gate.inFlight() >= 4, `at least 4 in-flight transcriptions for ${prefix}`)
    await tryUntil(() => gate.inFlight() >= 5, 1800)
    return { peakInFlight: gate.peakInFlight() }
  } finally {
    gate.release(200, 'batch done')
    await Promise.all(tasks)
  }
}

async function k7_2_failedConversionAnswersAcrossWorkers(
  transcribe: TranscribeDouble,
  world: Placed,
): Promise<unknown> {
  const tenant = tenantOf(world.tenant)
  const media = mediaOf(world)

  const tagA = `k7-2-a-${world.placement}`
  transcribe.fail(tagA)
  const refA = await uploadWav(world, `up-${tagA}`, tagA)
  const preparedA = await media['prepare-media']({ tenant, ref: refA })
  if (preparedA.outcome !== 'succeeded')
    throw new Error(`prepare-media A: ${JSON.stringify(preparedA)}`)
  const intakeAfterHolderFailure = await sendVoiceInput(world, world.first, `in-${tagA}`, refA)

  const tagB = `k7-2-b-${world.placement}`
  transcribe.fail(tagB)
  const refB = await uploadWav(world, `up-${tagB}`, tagB)
  await selectMediaLoop(world, world.first, `m-k72-${world.placement}`, [refB])
  await fastRoundOf(world, world.first, `in-${tagB}`, 'go-k7-2-b')
  const describedAfterSessionFailure = await media['describe-media']({ tenant, ref: refB })
  if (describedAfterSessionFailure.outcome !== 'succeeded')
    throw new Error(`describe-media B: ${JSON.stringify(describedAfterSessionFailure)}`)

  return {
    preparedOnHolder: preparedA.body.preprocess,
    intakeAfterHolderFailure,
    describedAfterSessionFailure: describedAfterSessionFailure.body.preprocess,
  }
}

describe('placement gaps group d: media and DRB', () => {
  let transcribe: TranscribeDouble
  let lab: LabDaemon

  beforeAll(async () => {
    transcribe = await startTranscribeDouble()
    lab = await startLabDaemon({
      prefix: 'lab-gaps-d',
      script: { ...SCRIPT, transcriptions: transcribe.url },
      distribution: labDistribution(1000),
    })
  }, 240_000)

  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
    await transcribe.close()
  }, 60_000)

  it(
    'K1-10: an observer of a medium hears when a conversion on another worker starts and fails',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k1-10', world =>
        k1_10_mediaWatchAcrossWorkers(transcribe, world),
      )
      expect(seen.together).toEqual({ sawStart: true, sawFail: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-10: describe-media reports running while another worker converts the medium',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k3-10', world =>
        k3_10_describeRunningConversion(transcribe, world),
      )
      expect(seen.together).toEqual({ preprocess: { kind: 'running' } })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K4-2: prepare-media and a session loop convert the same medium once across workers (ME-11)',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k4-2', world =>
        k4_2_singleConversionAcrossWorkers(transcribe, world),
      )
      expect(seen.together).toEqual({ prepareOutcome: 'succeeded', upstreamCalls: 1 })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K4-3: reconciling which DRB a session uses runs serially across workers without duplicate marks',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const togetherWorld = await place(lab, 'together', 'k4-3')
      expect(await k4_3_drbReachSerialAcrossWorkers(togetherWorld)).toEqual({
        duplicateUsedForSameSession: false,
      })
      const apartWorld = await place(lab, 'apart', 'k4-3')
      expect(await k4_3_drbReachSerialAcrossWorkers(apartWorld)).toEqual({
        duplicateUsedForSameSession: false,
      })
    },
  )

  it(
    'K4-8 (Uf-6): unsubscribing in a session waits for an in-flight subscription pass on the tenant holder so no forgotten subscription remains',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k4-8', k4_8_drbSubscriptionSettleAcrossWorkers)
      expect(seen.together).toEqual({ hasForgottenSubscriptionsAfterUnsubscribe: false })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K5-4a (Uf-5): remote transcription engine concurrency cap holds across the whole deployment rather than per worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k5-4a', world =>
        k5_4a_transcribeConcurrencyAcrossWorkers(transcribe, world),
      )
      expect(seen.together).toEqual({ peakInFlight: 4 })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K7-2: a failed conversion on one worker is reported as failed rather than not-started or unended on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k7-2', world =>
        k7_2_failedConversionAnswersAcrossWorkers(transcribe, world),
      )
      expect(seen.together).toMatchObject({
        preparedOnHolder: { kind: 'failed', reason: 'engine-unavailable' },
        intakeAfterHolderFailure: {
          outcome: 'invalid',
          body: {
            reason: expect.stringContaining('preparing the medium failed: engine-unavailable'),
          },
        },
        describedAfterSessionFailure: { kind: 'failed', reason: 'engine-unavailable' },
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )
})
