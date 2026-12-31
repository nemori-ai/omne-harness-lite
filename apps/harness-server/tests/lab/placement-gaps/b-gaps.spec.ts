// @module-tag slow
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testPeer, type BearerVerdict, type PeerAction } from '../../rows/mcp/peer.ts'
import {
  place,
  roundOf,
  startLabDaemon,
  stopped,
  underBoth,
  until,
  type LabDaemon,
  type Placed,
  type Placement,
} from '../../support/lab-placement.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  BASE_SCRIPT,
  DEFAULT_CHAT_MODEL,
  SCRATCH_ROOT,
  cancelOpenRuns,
  crashSlot1,
  createSessionOnSlot,
  doneCount,
  firstSlotOf,
  jsonObject,
  jsonString,
  mcpClient,
  prepareScratch,
  querySessionAndTenantUsage,
  readDiagnostics,
  readyCount,
  resetFiles,
  restoreBaseScript,
  roundWithModel,
  setOrdinarySetting,
  setPermissionSetting,
  startInput,
  toolClient,
  writeScriptFile,
} from './b-support.ts'

const ECHO_ACTION: PeerAction = {
  name: 'echo',
  description: 'Echoes text.',
  answer: 'echo',
}

const linesWith = (history: string, ...words: readonly string[]): string[] =>
  history
    .split('\n')
    .filter(line => words.some(word => line.includes(word)))
    .map(line => line.replace(/^#\d+\s+/u, ''))

async function k23ProviderPreferencesScenario(world: Placed): Promise<unknown> {
  await roundWithModel(world, world.first, DEFAULT_CHAT_MODEL, '预热偏好 k23')
  const owner = { kind: 'asset', category: 'model-provider', name: 'openrouter' } as const
  await setOrdinarySetting(
    world,
    owner,
    'model-reasoning-efforts',
    jsonObject({ [DEFAULT_CHAT_MODEL]: jsonString('low') }),
  )
  const history = await roundOf(world, world.first, '检验档位 k23')
  const listed = await world.clients().model['list-models']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(world.first),
  })
  if (listed.outcome !== 'succeeded')
    throw new Error(`list-models failed: ${JSON.stringify(listed)}`)
  const chosen = listed.body.models.find(item => item.route === DEFAULT_CHAT_MODEL)
  return {
    defaultReasoningEffort: chosen?.defaultReasoningEffort ?? null,
    round: linesWith(history, '档位已更新为 low。', '档位仍是旧值。'),
  }
}

async function k311StreamAfterCrash(lab: LabDaemon, placement: Placement) {
  const world = await place(lab, placement, 'k311')
  const stop = new AbortController()
  const sawLiveProjection: string[] = []
  let ended = false
  try {
    writeScriptFile(lab, 'not-json')
    await startInput(world, world.first, '流式续收 k311')
    await until(async () => {
      const diag = await readDiagnostics(world, world.first)
      const attempts = diag.runs[0]?.modelCalls[0]?.dispatches.length ?? 0
      return attempts >= 1
    }, 'first dispatch attempt to fail on slot 1')
    restoreBaseScript(lab)
    await crashSlot1(world)
    const watchOnce = async () => {
      const stream = world
        .clients()
        .session.observe['observe-session'](
          { tenant: tenantOf(world.tenant), session: sessionRef(world.first) },
          { signal: stop.signal },
        )
      for (;;) {
        const next = await stream.next()
        if (next.done === true) return
        const frame = next.value
        if (frame.kind === 'state' && frame.target !== null)
          sawLiveProjection.push(`state:${frame.target.projection}`)
        if (frame.kind === 'snapshot' || frame.kind === 'delta')
          sawLiveProjection.push(`${frame.kind}:${frame.projection}`)
      }
    }
    // One opened while the worker is down is ended: as a client does, it is opened again.
    const watching = (async () => {
      while (!stop.signal.aborted) {
        await watchOnce().catch(() => undefined)
        await new Promise(done => setTimeout(done, 200))
      }
    })()
    await until(async () => {
      const history = (await world.omne(['read-history', '--session', world.first])).stdout
      ended = /run\.terminal: .* ended: /u.test(history)
      return ended
    }, 'resumed model call to finish')
    // The resumed call may end before the observation is open: what is asked is that it opens and gives the session.
    await until(() => sawLiveProjection.length > 0, 'the observation to give the session')
    stop.abort()
    await watching.catch(() => undefined)
    return { ended, sawLiveStream: sawLiveProjection.length > 0 }
  } finally {
    restoreBaseScript(lab)
    stop.abort()
    await cancelOpenRuns(world, world.first)
  }
}

async function k312ObserveToolCallScenario(world: Placed): Promise<unknown> {
  const tag = `k312-${world.placement}`
  resetFiles(`${tag}.ready`, `${tag}.gate`)
  const gatePath = join(SCRATCH_ROOT, `${tag}.gate`)
  const readyPath = join(SCRATCH_ROOT, `${tag}.ready`)
  const stop = new AbortController()
  try {
    await startInput(world, world.first, `实时帧 ${tag}`)
    await until(() => existsSync(readyPath), `${tag} shell tool to emit first tick`)
    let reference = ''
    await until(async () => {
      const diag = await readDiagnostics(world, world.first)
      reference = diag.runs[0]?.toolCalls[0]?.reference ?? ''
      return reference !== ''
    }, 'tool call reference to appear in session diagnostics')
    const tenant = tenantOf(world.tenant)
    const tool = toolClient(world)
    // The command runs a moment before its record says so.
    let whileRunning: unknown = null
    await until(async () => {
      const read = await tool['read-call']({ tenant, reference })
      if (read.outcome !== 'succeeded') return false
      whileRunning = { outcome: read.outcome, phase: read.body.call.phase }
      return read.body.call.phase === 'running'
    }, 'the call to be read as running')
    writeFileSync(gatePath, '1')
    await until(async () => {
      const history = (await world.omne(['read-history', '--session', world.first])).stdout
      return /run\.terminal: .* ended: /u.test(history)
    }, 'tool run to end')
    const observedFrames: string[] = []
    let observeEnding: unknown = null
    const stream = tool.observe['observe-call']({ tenant, reference }, { signal: stop.signal })
    for (;;) {
      const step = await stream.next()
      if (step.done === true) {
        observeEnding = step.value
        break
      }
      observedFrames.push(
        step.value.kind === 'gap' ? 'gap' : `${step.value.kind}:${step.value.call.phase}`,
      )
    }
    return {
      whileRunning,
      observedFrames,
      observeEnding,
    }
  } finally {
    writeFileSync(gatePath, '1')
    stop.abort()
    await cancelOpenRuns(world, world.first)
  }
}

async function k312McpConnectionStateScenario(world: Placed): Promise<unknown> {
  let verdict: BearerVerdict = 'ok'
  const peer = await testPeer([ECHO_ACTION], {
    oauth: { authorizationServer: 'http://127.0.0.1:9', check: () => verdict },
  })
  try {
    await roundOf(world, world.first, '预热偏好 k23')
    const tenant = tenantOf(world.tenant)
    const { assets } = world.clients()
    const created = await assets['create-asset']({
      tenant,
      operation: `create-shop-${world.placement}`,
      category: 'mcp',
      name: 'shop',
      body: jsonObject({
        name: jsonString('shop'),
        transport: jsonString('streamable-http'),
        auth: jsonString('none'),
      }) as never,
    })
    expect(created).toMatchObject({ outcome: 'succeeded' })
    const owner = { kind: 'asset', category: 'mcp', name: 'shop' } as const
    await setOrdinarySetting(world, owner, 'target', jsonString(peer.target))
    await setPermissionSetting(world, owner, 'invoke', 'auto')
    const mcp = mcpClient(world)
    let refreshed = await mcp['refresh-endpoint']({ tenant, name: 'shop' })
    await until(async () => {
      refreshed = await mcp['refresh-endpoint']({ tenant, name: 'shop' })
      return refreshed.outcome === 'succeeded' && refreshed.body.refreshed === 'published'
    }, 'shop endpoint catalog to publish')
    await new Promise(done => setTimeout(done, 400))
    verdict = 'unauthorized'
    await roundOf(world, world.first, '调用端点 k312mcp')
    const read = await mcp['read-endpoint']({ tenant, name: 'shop' })
    if (read.outcome !== 'succeeded')
      throw new Error(`read-endpoint failed: ${JSON.stringify(read)}`)
    return {
      connectionState: read.body.endpoint.connection.state,
    }
  } finally {
    await cancelOpenRuns(world, world.first)
    await peer.close().catch(() => undefined)
  }
}

async function k53HostQuotaScenario(world: Placed): Promise<unknown> {
  const tag = `k53-${world.placement}`
  const gatePath = join(SCRATCH_ROOT, `${tag}.gate`)
  const readyDir = join(SCRATCH_ROOT, `${tag}-ready`)
  const doneDir = join(SCRATCH_ROOT, `${tag}-done`)
  rmSync(readyDir, { recursive: true, force: true })
  rmSync(doneDir, { recursive: true, force: true })
  rmSync(gatePath, { force: true })
  const slot = firstSlotOf(world.placement)
  const helpers: string[] = []
  try {
    for (let idx = 0; idx < 8; idx += 1) {
      helpers.push(await createSessionOnSlot(world, slot))
    }
    await Promise.all(helpers.map(session => startInput(world, session, `占满配额 ${tag}`)))
    await until(() => readyCount(tag) >= 64, `64 host acquisitions to open for ${tag}`)
    const probeHistory = await roundOf(world, world.second, '第六十五次 k53')
    writeFileSync(gatePath, '1')
    await until(() => doneCount(tag) >= 64, `64 host acquisitions to exit for ${tag}`)
    return {
      sixtyFifth: linesWith(probeHistory, '第六十五次通过。', '配额已满。'),
    }
  } finally {
    writeFileSync(gatePath, '1')
    const tenant = tenantOf(world.tenant)
    await Promise.all(
      helpers.map((session, idx) =>
        world
          .clients(slot)
          .session['archive-session']({
            tenant,
            session: sessionRef(session),
            controlId: `k53-arch-${tag}-${String(idx)}`,
          })
          .catch(() => undefined),
      ),
    )
    await new Promise(done => setTimeout(done, 800))
  }
}

async function k62PreviousDispatchAfterCrash(lab: LabDaemon, placement: Placement) {
  const world = await place(lab, placement, 'k62')
  try {
    const firstTurn = await roundWithModel(world, world.first, DEFAULT_CHAT_MODEL, '第一轮推理 k62')
    expect(firstTurn).toContain('第一轮完成。')
    await crashSlot1(world)
    const beforeOutLen = lab.out().length
    await startInput(world, world.first, '第二轮续写 k62')
    let finishedSecondTurn = false
    let waitedOnSourceUnreadable = false
    await until(async () => {
      waitedOnSourceUnreadable = lab.out().slice(beforeOutLen).includes('source-unreadable')
      const history = (await world.omne(['read-history', '--session', world.first])).stdout
      const endedCount = history
        .split('\n')
        .filter(line => /run\.terminal: .* ended: /u.test(line)).length
      finishedSecondTurn = endedCount >= 2 && history.includes('第二轮完成。')
      return finishedSecondTurn || waitedOnSourceUnreadable
    }, 'second turn after the holder came back to either finish or stall on source-unreadable')
    return {
      finishedSecondTurn,
      waitedOnSourceUnreadable,
    }
  } finally {
    await cancelOpenRuns(world, world.first)
  }
}

async function k67UsageAcrossSlotsScenario(world: Placed): Promise<unknown> {
  await roundOf(world, world.first, '统计用量 k67')
  return querySessionAndTenantUsage(world)
}

describe('group b placement gaps across model, tool, execution-host and usage', () => {
  let lab: LabDaemon | undefined

  beforeAll(async () => {
    prepareScratch()
    lab = await startLabDaemon({
      prefix: 'lab-placement-b',
      script: BASE_SCRIPT,
      serveArgs: ['--readiness-timeout-ms', '300000'],
    })
    writeFileSync(join(lab.root, 'workspace', 'todo.md'), '- 买菜\n')
  }, 360_000)

  afterAll(async () => {
    if (lab === undefined) return
    restoreBaseScript(lab)
    expect(await lab.stop(), stopped(lab)).toBe(0)
  }, 60_000)

  it(
    'K2-3: a session on another worker sees updated provider reasoning-effort preferences on its next turn and in list-models',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'k23-prefs', k23ProviderPreferencesScenario)
      expect(seen.together).toMatchObject({
        defaultReasoningEffort: 'low',
        round: expect.arrayContaining([expect.stringContaining('档位已更新为 low。')]),
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-12 (tool): reading and observing a tool call on tool/v1 succeeds even when the session runs on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'k312-tool', k312ObserveToolCallScenario)
      expect(seen.together).toEqual({
        whileRunning: { outcome: 'succeeded', phase: 'running' },
        observedFrames: ['snapshot:settled'],
        observeEnding: { kind: 'ended', reason: 'closed' },
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-12 (mcp): read-endpoint reflects the live MCP connection state after a session on another worker loses the peer',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'k312-mcp', k312McpConnectionStateScenario)
      expect(seen.together).toEqual({ connectionState: 'lost' })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K5-3: the per-tenant limit of 64 unsettled host acquisitions holds across the whole tenant rather than per worker process',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const seen = await underBoth(lab!, 'k53-quota', k53HostQuotaScenario)
      expect(seen.together).toEqual({
        sixtyFifth: [expect.stringContaining('配额已满。')],
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K6-7 (Ub-4): querying session or tenant usage returns model and tool calls executed on another worker slot',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'k67-usage', k67UsageAcrossSlotsScenario)
      expect(seen.together).toMatchObject({
        sessionCalls: 3,
        tenantCalls: 3,
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-11: after the worker holding a session falls and comes back, session observation still receives the live model stream',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const together = await k311StreamAfterCrash(lab!, 'together')
      expect(together).toEqual({ ended: true, sawLiveStream: true })
      const apart = await k311StreamAfterCrash(lab!, 'apart')
      expect(apart).toEqual(together)
    },
  )

  it(
    'K6-2 (#2305): after the worker holding a session falls following a reasoning turn, the next turn completes instead of waiting forever on source-unreadable',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const together = await k62PreviousDispatchAfterCrash(lab!, 'together')
      expect(together).toEqual({ finishedSecondTurn: true, waitedOnSourceUnreadable: false })
      const apart = await k62PreviousDispatchAfterCrash(lab!, 'apart')
      expect(apart).toEqual(together)
    },
  )
})
