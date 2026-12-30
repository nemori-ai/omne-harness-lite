// @module-tag slow
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { CurrentConditions } from '@omne-harness/agent-contract'
import {
  CurrentConditionsService,
  agentConditionsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { createSessionConditionsPlugin } from '@omne-harness/session-adapters/cordis'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { definitionMappingsKey } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { describe, expect, it } from 'vitest'
import { releasePlugins as cordis } from '../../support/release-plugins.ts'
import { defineRow } from '../../../src/row.ts'
import { defaultModesOf } from '../../../src/rows/session-conditions/index.ts'
import { runServe } from '../../../src/run.ts'
import { bodyOf, freePort, newScratch, operatorLayer, runOmne } from '../../r9/support.ts'
import { testAgents } from '../../support/test-agents.ts'
import { startModelGateway } from '../../fixtures/model-gateway.ts'
import { connectable, until } from '../../support/listening.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

type Answer = Readonly<{ ok: true } | { ok: false; kind: string }>
type Distribution = {
  rows: { id: string; plugin: string; config: { initialModelSelection?: unknown } }[]
}

const INJECTS = [definitionMappingsKey, sessionKey, storageKey, tenantDomainLookupKey]

function observedConditionsRow(answers: Answer[]) {
  class Observed extends CurrentConditionsService<unknown> {
    readonly read: CurrentConditions<unknown>['read']
    constructor(ctx: Context, read: CurrentConditions<unknown>['read']) {
      super(ctx)
      this.read = read
    }
  }
  const plugin: Plugin.Object = {
    name: 'session-conditions-observed',
    inject: INJECTS,
    async apply(ctx: Context) {
      const inner = ctx.isolate(agentConditionsKey, Symbol('observed-conditions'))
      await inner.plugin(
        createSessionConditionsPlugin<unknown>({
          defaultModes: defaultModesOf(ctx[definitionMappingsKey]),
        }),
      )
      new Observed(ctx, async input => {
        const service = inner.get(agentConditionsKey) as CurrentConditions<unknown> | undefined
        if (service === undefined) throw new Error('fixture: the inner conditions are not provided')
        const answer = await service.read(input)
        answers.push('failure' in answer ? { ok: false, kind: answer.failure.kind } : { ok: true })
        return answer
      })
    },
  }
  return defineRow({
    row: 'session-conditions',
    implementation: 'real',
    manifest: { provides: [agentConditionsKey], injects: INJECTS, sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin,
  })
}

const release = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
) as Distribution

/** The release without a model of its own for a definition that names none. */
function withoutStartingModel(): Distribution {
  const copy = structuredClone(release)
  const row = copy.rows.find(each => each.id === 'agent-adoptions')
  if (row === undefined) throw new Error('fixture: the release has no agent-adoptions row')
  delete row.config.initialModelSelection
  return copy
}

type Round = Readonly<
  | { created: true; first: Answer }
  | { created: false; status: number | null; outcome: unknown; reads: readonly Answer[] }
>

async function firstConditionsRead(distribution: Distribution): Promise<Round> {
  const { definition, ...row } = testAgents({ plain: {} })
  const dir = newScratch('starting-model-')
  const port = await freePort()
  const home = join(dir.base, 'home')
  const controller = new AbortController()
  const answers: Answer[] = []
  const gateway = await startModelGateway()
  gateway.trustInProcess()
  const finished = runServe({
    distribution: { ...distribution, rows: [...distribution.rows, row] },
    operator: operatorLayer({ storageRoot: dir.storageRoot, port, modelRoute: gateway.url }),
    plugins: {
      ...cordis,
      sessionConditionsRow: observedConditionsRow(answers),
      [row.plugin]: definition,
    },
    stateRoot: dir.stateRoot,
    stop: controller.signal,
    readinessTimeoutMs: READINESS_TIMEOUT_MS,
    shutdownDeadlineMs: 5000,
    write: () => undefined,
    stderr: () => undefined,
  })
  try {
    await until(() => connectable('127.0.0.1', port), 'the server to listen', 20_000)
    const cli = (args: readonly string[], credential?: string) =>
      runOmne({
        args: [...args],
        home,
        server: `http://127.0.0.1:${String(port)}`,
        cwd: dir.base,
        ...(credential === undefined ? {} : { credential }),
      })
    const credential = 'erin-pw-R2D236-7c1a'
    expect((await cli(['register', '--login-identifier', 'erin'], credential)).status).toBe(0)
    expect((await cli(['login', '--login-identifier', 'erin'], credential)).status).toBe(0)
    const created = await cli(['create-session', '--definition', 'plain'])
    if (created.status !== 0)
      return {
        created: false,
        status: created.status,
        outcome: created.result?.['outcome'],
        reads: [...answers],
      }
    const session = String(bodyOf(created)['session'])
    const sent = await cli(['send-input', '--session', session, '--text', 'hello'])
    expect(sent.status, sent.stderr).toBe(0)
    await until(() => answers.length > 0, 'the first agentConditions read', 30_000)
    return { created: true, first: answers[0] as Answer }
  } finally {
    controller.abort('test: stop')
    await finished.catch(() => undefined)
    await gateway.close()
    dir.remove()
  }
}

describe('a definition that names no model of its own', () => {
  it(
    'starts on the one of the deployment, and its session reads its current conditions at the first try',
    { timeout: 120_000 },
    async () => {
      expect(await firstConditionsRead(release)).toEqual({ created: true, first: { ok: true } })
    },
  )

  it(
    'when the deployment names none either, create-session is refused as invalid before Session reads anything',
    { timeout: 120_000 },
    async () => {
      expect(await firstConditionsRead(withoutStartingModel())).toEqual({
        created: false,
        status: 3,
        outcome: 'invalid',
        reads: [],
      })
    },
  )
})
