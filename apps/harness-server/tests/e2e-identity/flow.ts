import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startModelGateway, type ModelGateway } from '../fixtures/model-gateway.ts'
import {
  distributionPath,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedLoginId,
  savedLoginProof,
  savedTenant,
  startServer,
  writeOperator,
  type CliRun,
  type Rec,
  type ServerHandle,
} from '../r9/support.ts'
import { protocolClients, readHistoryPage } from '../support/protocol-clients.ts'

const PASSWORDS = {
  alice: 'alice-pw-MARKER-1a2b',
  bob: 'bob-pw-MARKER-3c4d',
  carol: 'carol-pw-MARKER-5e6f',
  dave: 'dave-pw-MARKER-7a8b',
} as const
const TEAM_NAME = 'k10-team'
const DEFAULT_TEAM_MODEL = 'default-team'
const SHORT_IDLE_SECONDS = 12
const SHORT_REFRESH_GRANULARITY_SECONDS = 1
const EXIT = { succeeded: 0, denied: 3 } as const

type Outcome = keyof typeof EXIT

export type Expected = Readonly<{ outcome: Outcome; exitCode: number }>

export type Probe = Readonly<{ name: string; expected: string; actual: string; ok: boolean }>

export type StepRecord = Readonly<{
  step: number
  label: string
  command: readonly string[]
  expected: Expected
  exitCode: number | null
  outcome: string | undefined
  probes: readonly Probe[]
  ok: boolean
  note?: string
}>

export type GovernanceRead = Readonly<{
  command: readonly string[]
  exitCode: number | null
  outcome: string | undefined
  msAfterLastBusiness: number
}>

export type FlowRecord = Readonly<{
  startedAt: string
  runs: readonly Readonly<{
    label: string
    port: number
    startup: Rec | undefined
    exitCode: number | null
    shutdown: Rec | undefined
    identityIdlePeriod: string
  }>[]
  steps: readonly StepRecord[]
  governanceReads: readonly GovernanceRead[]
  checks: readonly Probe[]
  aborted: string | undefined
}>

const probe = (name: string, expected: unknown, actual: unknown): Probe => {
  const e = typeof expected === 'string' ? expected : JSON.stringify(expected)
  const a = typeof actual === 'string' ? actual : JSON.stringify(actual)
  return { name, expected: e, actual: a, ok: e === a }
}

export const failedSteps = (record: FlowRecord): StepRecord[] =>
  record.steps.filter(step => !step.ok)
export const failedChecks = (record: FlowRecord): Probe[] => record.checks.filter(c => !c.ok)

const RUN_END_TIMEOUT_MS = 60_000

const count = (text: string, needle: string): number => text.split(needle).length - 1

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

const bodyOf = (run: CliRun): Record<string, unknown> => {
  const body = run.result?.['body']
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {}
}
const listOf = (run: CliRun, key: string): Record<string, unknown>[] => {
  const list = bodyOf(run)[key]
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : []
}
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const outcomeOf = (run: CliRun): string | undefined => {
  const outcome = run.result?.['outcome']
  return typeof outcome === 'string' ? outcome : undefined
}

type ReleaseRows = { rows: { id: string; config: Record<string, unknown> }[] }
function releaseIdentityConfig(): Record<string, unknown> {
  const release = JSON.parse(readFileSync(distributionPath, 'utf8')) as ReleaseRows
  const row = release.rows.find(entry => entry.id === 'identity')
  if (row === undefined) throw new Error('the release has no identity row')
  return row.config
}

export async function runIdentityFlow(): Promise<FlowRecord> {
  const scratch = newScratch('k10-id-')
  const startedAt = new Date().toISOString()
  const steps: StepRecord[] = []
  const checks: Probe[] = []
  const governanceReads: GovernanceRead[] = []
  const runs: Array<FlowRecord['runs'][number]> = []
  const outputs: string[] = []
  let gateway: ModelGateway | undefined
  let server: ServerHandle | undefined
  let aborted: string | undefined
  try {
    const port = await freePort()
    gateway = await startModelGateway()
    const gatewayUrl = gateway.url
    const extraCaPath = gateway.certPath
    const url = `http://127.0.0.1:${String(port)}`
    const homes = {
      alice: join(scratch.base, 'home-alice'),
      bob: join(scratch.base, 'home-bob'),
      carol: join(scratch.base, 'home-carol'),
      dave: join(scratch.base, 'home-dave'),
      daveApp: join(scratch.base, 'home-dave-app'),
    }

    const writeLayer = (name: string, idleSeconds: number | undefined): string => {
      const base = operatorLayer({ storageRoot: scratch.storageRoot, port, modelRoute: gatewayUrl })
      const ops = (base as { ops: { id: string; config?: object }[] }).ops.map(op =>
        op.id === 'session-access'
          ? {
              ...op,
              config: {
                ...op.config,
                historyKinds: ['message.user', 'message.assistant', 'run.started', 'run.terminal'],
              },
            }
          : op,
      )
      const path = join(scratch.base, name)
      const replaceIdentity = {
        kind: 'replace',
        id: 'identity',
        config: {
          ...releaseIdentityConfig(),
          idlePeriod: `PT${String(idleSeconds)}S`,
          accessRefreshGranularity: `PT${String(SHORT_REFRESH_GRANULARITY_SECONDS)}S`,
        },
      }
      writeOperator(path, { ops: idleSeconds === undefined ? ops : [...ops, replaceIdentity] })
      return path
    }
    const start = async (label: string, idleSeconds: number | undefined): Promise<ServerHandle> => {
      const handle = await startServer({
        stateRoot: scratch.stateRoot,
        operatorPath: writeLayer(`operator-${String(runs.length + 1)}.json`, idleSeconds),
        port,
        extraCaPath,
      })
      runs.push({
        label,
        port,
        startup: handle.records().find(record => record.kind === 'startup-result'),
        exitCode: null,
        shutdown: undefined,
        identityIdlePeriod:
          idleSeconds === undefined
            ? str(releaseIdentityConfig()['idlePeriod'])
            : `PT${String(idleSeconds)}S`,
      })
      return handle
    }
    const stop = async (handle: ServerHandle): Promise<void> => {
      const outcome = await handle.stop()
      const index = runs.length - 1
      const run = runs[index]
      if (run !== undefined)
        runs[index] = {
          ...run,
          exitCode: outcome.code,
          shutdown: outcome.records.find(record => record.kind === 'shutdown-result'),
        }
      outputs.push(outcome.stdout, outcome.stderr)
    }

    const cli = async (
      step: number,
      label: string,
      home: string,
      args: readonly string[],
      expected: Expected,
      options: { credential?: string; probes?: (run: CliRun) => Probe[] } = {},
    ): Promise<CliRun> => {
      const run = await runOmne({
        args,
        home,
        server: url,
        cwd: scratch.base,
        ...(options.credential === undefined ? {} : { credential: options.credential }),
      })
      outputs.push(run.stdout, run.stderr)
      const outcome = outcomeOf(run)
      const probes = options.probes?.(run) ?? []
      steps.push({
        step,
        label,
        command: run.command,
        expected,
        exitCode: run.status,
        outcome,
        probes,
        ok:
          outcome === expected.outcome &&
          run.status === expected.exitCode &&
          probes.every(entry => entry.ok),
      })
      return run
    }
    const ok: Expected = { outcome: 'succeeded', exitCode: EXIT.succeeded }
    const denied: Expected = { outcome: 'denied', exitCode: EXIT.denied }
    const lastStep = (): StepRecord => {
      const entry = steps[steps.length - 1]
      if (entry === undefined) throw new Error('no step yet')
      return entry
    }
    const must = (): void => {
      const entry = lastStep()
      if (!entry.ok) throw new Error(`step ${String(entry.step)} (${entry.label}) did not match`)
    }

    server = await start('first start (release idle period)', undefined)
    const startup = runs[0]?.startup
    checks.push(
      probe(
        'run 1 startup: accepting, outcome ready',
        { accepting: true, outcome: 'ready' },
        { accepting: startup?.['accepting'], outcome: startup?.['outcome'] },
      ),
    )

    await cli(0, 'A registers', homes.alice, ['register', '--login-identifier', 'alice'], ok, {
      credential: PASSWORDS.alice,
    })
    must()
    await cli(0, 'A logs in', homes.alice, ['login', '--login-identifier', 'alice'], ok, {
      credential: PASSWORDS.alice,
    })
    must()
    const registerB = await cli(
      0,
      'B registers',
      homes.bob,
      ['register', '--login-identifier', 'bob'],
      ok,
      { credential: PASSWORDS.bob },
    )
    must()
    await cli(0, 'B logs in', homes.bob, ['login', '--login-identifier', 'bob'], ok, {
      credential: PASSWORDS.bob,
    })
    must()
    const accountB = str(bodyOf(registerB)['accountId'])

    const created = await cli(
      1,
      'A create-organization',
      homes.alice,
      ['create-organization', '--name', TEAM_NAME, '--governance-model-id', DEFAULT_TEAM_MODEL],
      ok,
      {
        probes: run => [
          probe(
            'body has organizationId and tenantId',
            true,
            str(bodyOf(run)['organizationId']) !== '' && str(bodyOf(run)['tenantId']) !== '',
          ),
        ],
      },
    )
    must()
    const team = str(bodyOf(created)['organizationId'])
    const tA = str(bodyOf(created)['tenantId'])

    await cli(
      2,
      'A switch-current-tenant tA',
      homes.alice,
      ['switch-current-tenant', '--tenant-id', tA],
      ok,
      {
        probes: run => [
          probe('answer names tA', tA, str(bodyOf(run)['tenantId'])),
          probe('login.json of A now holds tA', tA, savedTenant(homes.alice)),
        ],
      },
    )
    must()

    await cli(
      3,
      'A issue-member-invitation B',
      homes.alice,
      ['issue-member-invitation', '--invited-login-identifier', 'bob'],
      ok,
      { probes: run => [probe('invitation is open', 'open', str(bodyOf(run)['state']))] },
    )
    must()

    const received = await cli(
      4,
      'B query-received-invitations',
      homes.bob,
      ['query-received-invitations'],
      ok,
      {
        probes: run => [
          probe(
            'one open invitation, to the team',
            [{ state: 'open', organizationId: team }],
            listOf(run, 'invitations').map(i => ({
              state: i['state'],
              organizationId: i['organizationId'],
            })),
          ),
        ],
      },
    )
    must()
    const firstInvitation = str(listOf(received, 'invitations')[0]?.['invitationId'])
    await cli(
      4,
      'B accept-member-invitation',
      homes.bob,
      ['accept-member-invitation', '--invitation-id', firstInvitation],
      ok,
      { probes: run => [probe('invitation is accepted', 'accepted', str(bodyOf(run)['state']))] },
    )
    must()
    let tB = ''
    await cli(4, 'B query-own-memberships', homes.bob, ['query-own-memberships'], ok, {
      probes: run => {
        const entry = listOf(run, 'memberships').find(m => m['organizationId'] === team)
        tB = str(entry?.['tenantId'])
        return [
          probe('B is a member of the team', 'member', str(entry?.['role'])),
          probe(
            'tB is a tenant of B in the team',
            true,
            tB !== '' && tB.includes(accountB) && tB.includes(team),
          ),
        ]
      },
    })
    must()

    const proofB = savedLoginProof(homes.bob)
    const waitRunsEnded = async (inputs: number, label: string): Promise<void> => {
      const waitUntil = Date.now() + RUN_END_TIMEOUT_MS
      let steady = 0
      let ended = false
      let last = ''
      while (Date.now() < waitUntil && !ended) {
        last = JSON.stringify(
          await readHistoryPage(
            protocolClients(url, () => ({ proof: proofB, tenant: tB })),
            tB,
            sessionId,
            '65536',
          ),
        )
        outputs.push(last)
        const started = count(last, '"run.started"')
        const settled =
          count(last, '"message.user"') === inputs &&
          started >= 1 &&
          started === count(last, '"run.terminal"')
        steady = settled ? steady + 1 : 0
        ended = steady >= 2
        if (!ended) await sleep(500)
      }
      checks.push(
        probe(
          label,
          { users: inputs, started: 'equal to terminal' },
          ended
            ? { users: inputs, started: 'equal to terminal' }
            : {
                users: count(last, '"message.user"'),
                started: count(last, '"run.started"'),
                terminal: count(last, '"run.terminal"'),
              },
        ),
      )
    }

    await cli(
      5,
      'B switch-current-tenant tB',
      homes.bob,
      ['switch-current-tenant', '--tenant-id', tB],
      ok,
      {
        probes: () => [probe('login.json of B holds tB', tB, savedTenant(homes.bob))],
      },
    )
    must()
    const session = await cli(
      5,
      'B create-session',
      homes.bob,
      ['create-session', '--definition', 'coding'],
      ok,
    )
    must()
    const sessionId = str(bodyOf(session)['session'])
    await cli(
      5,
      'B send-input',
      homes.bob,
      ['send-input', '--session', sessionId, '--text', 'k10 input 1'],
      ok,
    )
    must()
    await waitRunsEnded(1, 'the Run of the first input ended before the removal of B')

    await cli(
      6,
      'A query-organization-members',
      homes.alice,
      ['query-organization-members', '--organization-id', team],
      ok,
      {
        probes: run => [
          probe(
            'B is member',
            'member',
            str(listOf(run, 'members').find(m => m['accountId'] === accountB)?.['role']),
          ),
        ],
      },
    )
    must()
    await cli(
      6,
      'A remove-member B',
      homes.alice,
      [
        'remove-member',
        '--organization-id',
        team,
        '--account-id',
        accountB,
        '--expected-role',
        'member',
      ],
      ok,
    )
    must()

    await cli(
      7,
      'B send-input to the step-5 session',
      homes.bob,
      ['send-input', '--session', sessionId, '--text', 'k10 input 2'],
      denied,
    )
    await cli(
      7,
      'B create-session',
      homes.bob,
      ['create-session', '--definition', 'coding'],
      denied,
    )
    await cli(7, 'B query-current-tenant', homes.bob, ['query-current-tenant'], ok, {
      probes: run => [probe('current tenant is still tB', tB, str(bodyOf(run)['tenantId']))],
    })

    await cli(
      8,
      'A issue-member-invitation B (again)',
      homes.alice,
      ['issue-member-invitation', '--invited-login-identifier', 'bob'],
      ok,
    )
    must()
    const received2 = await cli(
      8,
      'B query-received-invitations',
      homes.bob,
      ['query-received-invitations'],
      ok,
      {
        probes: run => [
          probe(
            'one open invitation',
            1,
            listOf(run, 'invitations').filter(i => i['state'] === 'open').length,
          ),
        ],
      },
    )
    must()
    const secondInvitation = str(
      listOf(received2, 'invitations').find(i => i['state'] === 'open')?.['invitationId'],
    )
    await cli(
      8,
      'B accept-member-invitation',
      homes.bob,
      ['accept-member-invitation', '--invitation-id', secondInvitation],
      ok,
      {
        probes: run => [
          probe(
            'a different invitation than the first, accepted',
            true,
            secondInvitation !== firstInvitation && str(bodyOf(run)['state']) === 'accepted',
          ),
        ],
      },
    )
    must()
    await cli(8, 'B query-own-memberships', homes.bob, ['query-own-memberships'], ok, {
      probes: run => {
        const entry = listOf(run, 'memberships').find(m => m['organizationId'] === team)
        return [
          probe('role is member', 'member', str(entry?.['role'])),
          probe('tenantId is still tB', tB, str(entry?.['tenantId'])),
          probe('current tenant of the login is still tB', tB, savedTenant(homes.bob)),
        ]
      },
    })

    await cli(
      9,
      'B send-input to the step-5 session',
      homes.bob,
      ['send-input', '--session', sessionId, '--text', 'k10 input 3'],
      ok,
    )
    await waitRunsEnded(2, 'the Runs of both accepted inputs ended before the stop')

    await cli(
      10,
      'A send-input to the session of B with tB',
      homes.alice,
      ['send-input', '--session', sessionId, '--text', 'k10 intruder', '--tenant', tB],
      denied,
    )
    const proofA = savedLoginProof(homes.alice)
    const history = await readHistoryPage(
      protocolClients(url, () => ({ proof: proofA, tenant: tB })),
      tB,
      sessionId,
      '65536',
    )
    const historyText = JSON.stringify(history)
    outputs.push(historyText)
    const historyOutcome: unknown = history.outcome
    steps.push({
      step: 10,
      label:
        'A read-history of the session of B with tB (protocol client of session/v3: the CLI has no read-history command)',
      command: [
        'CALL',
        'session/v3',
        'operation=read-history',
        'tenant=tB',
        'session=<session of B>',
      ],
      expected: denied,
      exitCode: null,
      outcome: typeof historyOutcome === 'string' ? historyOutcome : undefined,
      probes: [probe('the answer holds no history text', false, historyText.includes('k10 input'))],
      ok: historyOutcome === 'denied' && !historyText.includes('k10 input'),
    })

    await cli(
      11,
      'A change-member-role B super-admin',
      homes.alice,
      [
        'change-member-role',
        '--organization-id',
        team,
        '--account-id',
        accountB,
        '--expected-role',
        'member',
        '--target-role',
        'super-admin',
      ],
      ok,
    )
    must()
    await cli(11, 'A leave-organization', homes.alice, ['leave-organization'], ok)
    must()
    await cli(
      11,
      'B leave-organization (last super-admin)',
      homes.bob,
      ['leave-organization'],
      denied,
    )

    const staleBob = join(scratch.base, 'home-bob-stale')
    cpSync(homes.bob, staleBob, { recursive: true })
    await cli(12, 'B revoke-login (own login)', homes.bob, ['revoke-login'], ok, {
      probes: () => [
        probe('login.json of B is deleted', false, existsSync(join(homes.bob, 'login.json'))),
      ],
    })
    must()
    await cli(
      12,
      'B create-session with the revoked login (copy of the home before logout)',
      staleBob,
      ['create-session', '--definition', 'coding'],
      denied,
    )
    await cli(
      12,
      'B send-input with the revoked login (copy of the home before logout)',
      staleBob,
      ['send-input', '--session', sessionId, '--text', 'k10 after logout'],
      denied,
    )

    const loginOfD = async (step: number, where: string, home: string): Promise<string> => {
      await cli(step, `D logs in ${where}`, home, ['login', '--login-identifier', 'dave'], ok, {
        credential: PASSWORDS.dave,
      })
      must()
      return savedLoginId(home)
    }
    const works = ['create-session', '--definition', 'coding'] as const
    await cli(14, 'D registers', homes.dave, ['register', '--login-identifier', 'dave'], ok, {
      credential: PASSWORDS.dave,
    })
    must()
    await loginOfD(14, 'here', homes.dave)
    const inTheApp = await loginOfD(14, 'in the app', homes.daveApp)
    await cli(14, 'D works in the app', homes.daveApp, works, ok)
    must()
    await cli(
      14,
      'D revokes the login of the app from here',
      homes.dave,
      ['revoke-login', '--target-login', inTheApp],
      ok,
    )
    await cli(14, 'the next call of the app with its revoked login', homes.daveApp, works, denied)
    await cli(14, 'D goes on working here', homes.dave, works, ok)

    const again = await loginOfD(15, 'in the app again', homes.daveApp)
    const staleDave = join(scratch.base, 'home-dave-stale')
    cpSync(homes.dave, staleDave, { recursive: true })
    await cli(15, 'D revokes the login here first', homes.dave, ['revoke-login'], ok)
    must()
    await cli(
      15,
      'the revoked login (copy of the home before logout) revokes the one of the app',
      staleDave,
      ['revoke-login', '--target-login', again],
      denied,
    )
    await cli(15, 'the login of the app stands', homes.daveApp, works, ok)

    await stop(server)
    server = undefined
    checks.push(probe('run 1 stopped in order (exit 0)', 0, runs[0]?.exitCode))

    server = await start(
      `second start (idle period PT${String(SHORT_IDLE_SECONDS)}S)`,
      SHORT_IDLE_SECONDS,
    )
    const startup2 = runs[1]?.startup
    checks.push(
      probe(
        'run 2 startup: accepting, outcome ready',
        { accepting: true, outcome: 'ready' },
        { accepting: startup2?.['accepting'], outcome: startup2?.['outcome'] },
      ),
    )
    await cli(13, 'C registers', homes.carol, ['register', '--login-identifier', 'carol'], ok, {
      credential: PASSWORDS.carol,
    })
    must()
    await cli(13, 'C logs in', homes.carol, ['login', '--login-identifier', 'carol'], ok, {
      credential: PASSWORDS.carol,
    })
    must()
    const loginAt = Date.now()
    const carolSession = await cli(
      13,
      'C create-session (a successful business access)',
      homes.carol,
      ['create-session', '--definition', 'coding'],
      ok,
    )
    must()
    const carolSessionId = str(bodyOf(carolSession)['session'])
    let businessAt = Date.now()
    let round = 0
    const businessStepsFrom = steps.length
    while (Date.now() - loginAt < SHORT_IDLE_SECONDS * 1000 + 5000) {
      await sleep(2500)
      round += 1
      await cli(
        13,
        `C send-input #${String(round)} (${String(Math.round((Date.now() - loginAt) / 1000))} s after login)`,
        homes.carol,
        ['send-input', '--session', carolSessionId, '--text', `k10 busy ${String(round)}`],
        ok,
      )
      if (lastStep().ok) businessAt = Date.now()
    }
    checks.push(
      probe(
        'the login passed its first idle deadline and every business request succeeded',
        true,
        Date.now() - loginAt > SHORT_IDLE_SECONDS * 1000 &&
          steps.slice(businessStepsFrom).every(entry => entry.ok),
      ),
    )
    const giveUpAt = businessAt + SHORT_IDLE_SECONDS * 1000 + 15_000
    for (;;) {
      await sleep(2000)
      const run = await runOmne({
        args: ['query-current-tenant'],
        home: homes.carol,
        server: url,
        cwd: scratch.base,
      })
      outputs.push(run.stdout, run.stderr)
      const outcome = outcomeOf(run)
      governanceReads.push({
        command: run.command,
        exitCode: run.status,
        outcome,
        msAfterLastBusiness: Date.now() - businessAt,
      })
      if (outcome === 'denied' || Date.now() > giveUpAt) break
    }
    const firstDenied = governanceReads.find(entry => entry.outcome === 'denied')
    const before = governanceReads.filter(
      entry =>
        firstDenied === undefined || entry.msAfterLastBusiness < firstDenied.msAfterLastBusiness,
    )
    checks.push(
      probe(
        'governance reads alone end in denied (exit 3)',
        { outcome: 'denied', exitCode: 3 },
        {
          outcome: firstDenied?.outcome,
          exitCode: firstDenied?.exitCode,
        },
      ),
      probe(
        'every governance read before the first denied succeeded',
        true,
        before.length > 0 && before.every(entry => entry.outcome === 'succeeded'),
      ),
      probe(
        'the first denied came at least (idle period - 1.5 s) after the last business request',
        true,
        firstDenied !== undefined &&
          firstDenied.msAfterLastBusiness >= SHORT_IDLE_SECONDS * 1000 - 1500,
      ),
    )
    await cli(
      13,
      'C send-input after the idle deadline (not revived)',
      homes.carol,
      ['send-input', '--session', carolSessionId, '--text', 'k10 late'],
      denied,
    )

    await stop(server)
    server = undefined
    checks.push(probe('run 2 stopped in order (exit 0)', 0, runs[1]?.exitCode))

    const text = outputs.join('\n')
    checks.push(
      probe(
        'no captured output holds a login proof or a password',
        0,
        [proofA, ...Object.values(PASSWORDS)].filter(secret => text.includes(secret)).length,
      ),
    )
  } catch (error) {
    aborted = error instanceof Error ? error.message : String(error)
  } finally {
    if (server !== undefined) await server.kill().catch(() => undefined)
    if (gateway !== undefined) await gateway.close().catch(() => undefined)
    scratch.remove()
  }
  return { startedAt, runs, steps, governanceReads, checks, aborted }
}
