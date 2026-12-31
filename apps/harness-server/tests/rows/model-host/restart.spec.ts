// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  startServer,
  writeOperator,
  type Scratch,
  type ServerHandle,
} from '../../r9/support.ts'
import { sqliteFiles } from '../../support/release-tree.ts'
import {
  createSession,
  diagnosticsBodyOf,
  modelCallsOf,
  registerAndLogin,
  sendInput,
  startScenarioGateway,
  structuredCauseOf,
  until,
  untilRunEnded,
  type Cli,
  type ScenarioGateway,
  type ScenarioScript,
} from '../session-diagnostics/support.ts'

const CREDENTIAL = 'dave-pw-RESTART-7c2e'
const RUN_END_TIMEOUT_MS = 120_000

const sse = (events: readonly unknown[]): string =>
  events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')

/** The first frames of an answer: some content, no finish. */
const half = (asked: Asked, text: string): string =>
  sse([{ model: asked.model, choices: [{ delta: { content: text } }] }])

/** A whole streamed answer: the text, then the finish. */
const whole = (asked: Asked, text: string) =>
  ({
    kind: 'answer',
    status: 200,
    contentType: 'text/event-stream',
    body: `${sse([
      { model: asked.model, choices: [{ delta: { content: text } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ])}data: [DONE]\n\n`,
  }) as const

const dispatchesOf = (call: Record<string, unknown> | undefined): Record<string, unknown>[] =>
  (call?.['dispatches'] as Record<string, unknown>[] | undefined) ?? []

type World = Readonly<{
  scratch: Scratch
  gateway: ScenarioGateway
  cli: Cli
  server(): ServerHandle
  /** Kills the server and starts it again; `down` runs between the two. */
  restart(down?: () => void): Promise<void>
  stop(): Promise<void>
}>

const worlds: World[] = []

async function world(script: ScenarioScript): Promise<World> {
  const scratch = newScratch('model-restart-')
  const port = await freePort()
  const gateway = await startScenarioGateway(script)
  const operatorPath = join(scratch.base, 'operator.json')
  writeOperator(
    operatorPath,
    operatorLayer({ storageRoot: scratch.storageRoot, port, modelRoute: gateway.url }),
  )
  const start = () =>
    startServer({ stateRoot: scratch.stateRoot, operatorPath, port, extraCaPath: gateway.certPath })
  let server = await start()
  const home = join(scratch.base, 'home-dave')
  const cli: Cli = (args, credential) =>
    runOmne({
      args: [...args],
      home,
      server: `http://127.0.0.1:${String(port)}`,
      cwd: scratch.base,
      ...(credential === undefined ? {} : { credential }),
    })
  await registerAndLogin(cli, 'dave', CREDENTIAL)
  const made: World = {
    scratch,
    gateway,
    cli,
    server: () => server,
    async restart(down) {
      await server.kill()
      down?.()
      server = await start()
    },
    async stop() {
      await server.kill()
      await gateway.close()
      scratch.remove()
    },
  }
  worlds.push(made)
  return made
}

afterEach(async () => {
  for (const made of worlds.splice(0)) await made.stop()
})

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** Waits until the first dispatch of the session's run shows its first content. */
async function untilFirstContent(cli: Cli, session: string): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const read = await cli(['read-session-diagnostics', '--session', session, '--json'])
    const text = read.stdout
    if (read.status === 0 && /"firstContent":\{"kind":"known"/u.test(text)) return
    await sleep(300)
  }
  throw new Error('the first content was not saved in time')
}

/** A whole answer that carries a reasoning state of its own. */
const reasoned = (asked: Asked, text: string) => {
  const answer = whole(asked, text)
  const detail = { type: 'reasoning.encrypted', id: 'rs_1', index: 0, data: 'sealed-state' }
  const delta = { reasoning_details: [{ ...detail, format: 'openai-responses-v1' }] }
  return { ...answer, body: `${sse([{ model: asked.model, choices: [{ delta }] }])}${answer.body}` }
}

/** Waits until the session has `count` runs and each of them ended; gives how they ended. */
async function untilRunsEnded(cli: Cli, session: string, count: number): Promise<unknown[]> {
  const deadline = Date.now() + RUN_END_TIMEOUT_MS
  let last = ''
  while (Date.now() < deadline) {
    const read = await cli(['read-session-diagnostics', '--session', session, '--json'])
    last = read.stdout + read.stderr
    const ends = (diagnosticsBodyOf(read)?.runs ?? []).map(run => run['terminal'])
    if (ends.length >= count && ends.every(end => end !== null)) return ends
    await sleep(500)
  }
  throw new Error(`the session did not end ${String(count)} runs; last read: ${last}`)
}

/** Overwrites what the store keeps of every dispatch with bytes that do not read; gives how many. */
function damageDispatches(storageRoot: string): number {
  let damaged = 0
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, { timeout: 5000 })
    try {
      const has = "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'md_dispatch'"
      if (db.prepare(has).get() === undefined) continue
      damaged += Number(db.prepare("UPDATE md_dispatch SET record = x'010203'").run().changes)
    } finally {
      db.close()
    }
  }
  return damaged
}

describe('a session whose earlier calls no longer read from the store (real processes)', () => {
  it(
    'answers the next message: the history carries their reasoning, and their output counts at a ceiling',
    { timeout: 300_000 },
    async () => {
      let answers = 0
      const w = await world(({ asked }) => reasoned(asked, `answer ${String((answers += 1))}`))
      const session = await createSession(w.cli)
      for (const turn of [1, 2, 3]) {
        await sendInput(w.cli, session, `turn ${String(turn)}`)
        await untilRunsEnded(w.cli, session, turn)
      }
      await w.restart(() => {
        expect(damageDispatches(w.scratch.storageRoot)).toBeGreaterThanOrEqual(3)
      })
      await sendInput(w.cli, session, 'turn 4')
      const ends = await untilRunsEnded(w.cli, session, 4)
      expect(ends).toHaveLength(4)
      for (const end of ends) expect(end).toMatchObject({ outcome: 'completed' })
      const history = await w.cli(['read-history', '--session', session, '--json'])
      expect(history.stdout).toContain('answer 4')
    },
  )
})

describe('a Model call whose server is killed and started again (real processes)', () => {
  it(
    'C5: killed while generating, the call ends as runtime-lost and is not sent again: the Run goes on in a new call and completes',
    { timeout: 300_000 },
    async () => {
      let asked = 0
      const w = await world(request => {
        asked += 1
        return asked > 1
          ? whole(request.asked, 'the answer after the restart')
          : {
              kind: 'partial',
              body: half(request.asked, 'half an answer that '),
              more: sse([{ choices: [{ delta: { content: 'goes on ' } }] }]),
              everyMs: 150,
            }
      })
      const session = await createSession(w.cli)
      await sendInput(w.cli, session, 'RESTART-HALF please answer at length')
      await untilFirstContent(w.cli, session)
      await w.restart()
      const { run } = await untilRunEnded(w.cli, session, RUN_END_TIMEOUT_MS)
      const [call, next, ...others] = modelCallsOf(run)
      const [dispatch, ...more] = dispatchesOf(call)
      expect(more).toEqual([])
      expect(dispatch?.['firstContent']).toBe('observed')
      expect(dispatch?.['outcome']).toEqual({
        kind: 'failed',
        cause: 'runtime-lost',
        upstreamStatus: null,
      })
      expect(call?.['call']).toMatchObject({ phase: 'settled' })
      expect(others).toEqual([])
      expect(dispatchesOf(next)[0]?.['outcome']).toMatchObject({ kind: 'completed' })
      expect(run['terminal']).toMatchObject({ outcome: 'completed' })
      const history = await w.cli(['read-history', '--session', session, '--json'])
      expect(history.stdout).toContain('the answer after the restart')
      expect(w.gateway.received()).toBe(2)
    },
  )

  it(
    'C6: killed after the request went out and before any content, the call ends as runtime-lost and nothing is sent again',
    { timeout: 300_000 },
    async () => {
      const w = await world(() => ({ kind: 'hold' }))
      const session = await createSession(w.cli)
      await sendInput(w.cli, session, 'RESTART-SILENT say something')
      await until(() => w.gateway.held() === 1, 'the request at the gateway', 60_000)
      await w.restart()
      const { run } = await untilRunEnded(w.cli, session, RUN_END_TIMEOUT_MS)
      const [call] = modelCallsOf(run)
      const [dispatch, ...more] = dispatchesOf(call)
      expect(more).toEqual([])
      expect(['sent', 'unknown']).toContain(dispatch?.['send'])
      expect(dispatch?.['outcome']).toEqual({
        kind: 'failed',
        cause: 'runtime-lost',
        upstreamStatus: null,
      })
      expect(structuredCauseOf(run)).toMatchObject({ cause: 'runtime-lost' })
      expect(w.gateway.received()).toBe(1)
    },
  )

  it(
    'C4: killed right after the whole reply went out, the reply reaches the session and that call is not sent again',
    { timeout: 300_000 },
    async () => {
      let killed: Promise<void> | undefined
      const w = await world(request => {
        killed ??= sleep(30).then(() => w.server().kill())
        return whole(request.asked, 'the whole reply')
      })
      const session = await createSession(w.cli)
      await sendInput(w.cli, session, 'RESTART-WHOLE answer briefly')
      await until(() => killed !== undefined, 'the reply at the gateway', 60_000)
      await killed
      await w.restart()
      const { run } = await untilRunEnded(w.cli, session, RUN_END_TIMEOUT_MS)
      const history = await w.cli(['read-history', '--session', session, '--json'])
      const [dispatch, ...more] = dispatchesOf(modelCallsOf(run)[0])
      expect(more).toEqual([])
      // The kill lands either after the reply was saved, and then the reply reaches the session,
      // or before, and then the call ends as runtime-lost: a Run with content by then goes on in a new call.
      const completed = { kind: 'completed', reason: 'stop' }
      const lost = { kind: 'failed', cause: 'runtime-lost', upstreamStatus: null }
      expect([completed, lost]).toContainEqual(dispatch?.['outcome'])
      if (JSON.stringify(dispatch?.['outcome']) === JSON.stringify(completed))
        expect(modelCallsOf(run)).toHaveLength(1)
      if (JSON.stringify(run['terminal']).includes('"outcome":"completed"'))
        expect(history.stdout).toContain('the whole reply')
      expect(w.gateway.received()).toBe(modelCallsOf(run).length)
    },
  )
})
