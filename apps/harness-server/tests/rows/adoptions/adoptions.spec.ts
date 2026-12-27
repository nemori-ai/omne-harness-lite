import type { AdoptionEvidenceCommand } from '@omne-harness/session-contract'
import { modesAdoptionOf } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { describe, expect, test } from 'vitest'
import {
  adoptionOf,
  adoptionsConfig,
  candidateOf,
  environment,
  modesOf,
  readingOf,
} from './definitions.ts'
import {
  access,
  createCommand,
  deployed,
  factsOf,
  reloadCommand,
  serveRows,
  startRunCommand,
  withLiveTree,
  type Captured,
} from './support.ts'

function consumers(services: Captured) {
  const sessionCommits: unknown[] = []
  const agentReservations: unknown[] = []
  return {
    sessionCommits,
    agentReservations,
    async create(command: AdoptionEvidenceCommand) {
      const prepared = await services.source.prepare(command)
      if ('ok' in prepared) sessionCommits.push({ command, guards: prepared.ok })
      return prepared
    },
    async reserve(adoption: Parameters<Captured['agent']['resolve']>[0]['adoption']) {
      const resolved = await services.agent.resolve({ ...access, adoption })
      if ('ok' in resolved) agentReservations.push(resolved.ok.definition.name)
      return resolved
    },
  }
}

const failureOf = (outcome: object) => ('failure' in outcome ? outcome.failure : undefined)

describe('one reading of the definitions, one content identity', () => {
  test('the Session source reads what the trusted service gives', async () => {
    const { value } = await withLiveTree(deployed(), ({ mappings, source }) => ({
      identities: [mappings.identity, source.mappings.identity],
    }))
    expect(value.identities[0]).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(new Set(value.identities).size).toBe(1)
  })

  test('the material of every command names the identity of that table', async () => {
    const { value } = await withLiveTree(deployed(), async ({ mappings, source }) => {
      const created = await source.prepare(createCommand('alpha'))
      const started = await source.prepare(startRunCommand(candidateOf('alpha')))
      const reloaded = await source.prepare(reloadCommand(candidateOf('beta')))
      return { identity: mappings.identity, created, started, reloaded }
    })
    for (const prepared of [value.started, value.reloaded]) {
      if (!('ok' in prepared)) throw new Error('expected material')
      expect(prepared.ok).toHaveLength(1)
      expect(factsOf(prepared.ok[0]!)).toMatchObject({ version: 1, table: value.identity })
    }
    if (!('ok' in value.created)) throw new Error('expected material')
    expect(value.created.ok).toHaveLength(1)
    expect(factsOf(value.created.ok[0]!)).toMatchObject({
      version: 1,
      initialAdoption: { boundary: { digest: value.identity } },
    })
  })

  test('the identity follows what the deployment says of every definition, not the order of its keys', () => {
    const identity = (config: Parameters<typeof adoptionsConfig>[0]) =>
      readingOf([], { config: config ?? {} }).identity
    const { runtime } = adoptionsConfig()
    const reordered = {
      modes: { collaboration: 'co-work', environment, permission: 'never' },
      entryContract: runtime.entryContract,
      execution: runtime.execution,
    } as const
    expect(identity({ runtime: reordered })).toBe(identity({}))
    expect(identity({ runtime: { ...runtime, modes: modesOf('auto-drive') } })).not.toBe(
      identity({}),
    )
  })

  test('changing the modes of the deployment changes the material of a creation in its default modes', async () => {
    const sourceUnder = async (collaboration: 'co-work' | 'auto-drive') => {
      const { runtime } = adoptionsConfig()
      const config = { runtime: { ...runtime, modes: modesOf(collaboration) } }
      const { value } = await withLiveTree(
        deployed(),
        ({ mappings, source }) =>
          source.prepare(
            createCommand('alpha', {
              modes: {
                kind: 'tenant-default',
                source: modesAdoptionOf(mappings.modesFor('alpha')),
              },
            }),
          ),
        { config },
      )
      if (!('ok' in value)) throw new Error('expected material')
      const initial = factsOf(value.ok[0]!)['initialAdoption'] as { source: { digest: string } }
      return initial.source.digest
    }
    expect(await sourceUnder('auto-drive')).not.toBe(await sourceUnder('co-work'))
  })
})

describe('an unknown definition produces no business write', () => {
  test('an unknown name gets a failure and the Session consumer commits nothing', async () => {
    const { value } = await withLiveTree(deployed(), async services => {
      const run = consumers(services)
      const unknown = await run.create(createCommand('missing'))
      const writesAfterUnknown = run.sessionCommits.length
      const known = await run.create(createCommand('alpha'))
      return { unknown, writesAfterUnknown, known, writesAfterKnown: run.sessionCommits.length }
    })
    // This tree keeps no assets of tenants: whether a tenant holds a definition of that name cannot be read.
    expect(failureOf(value.unknown)).toMatchObject({
      kind: 'unavailable',
      diagnostic: 'the assets of the tenant cannot be read',
    })
    expect(value.writesAfterUnknown).toBe(0)
    expect('ok' in value.known).toBe(true)
    expect(value.writesAfterKnown).toBe(1)
  })

  test('an unknown name is not answered with the first entry or any default definition', async () => {
    const { value } = await withLiveTree(deployed(), ({ source }) =>
      source.prepare(createCommand('gamma')),
    )
    expect('ok' in value).toBe(false)
    expect(JSON.stringify(value)).not.toContain('alpha')
  })

  test.each([
    [
      'candidate digest',
      createCommand('alpha', {
        definition: { name: 'alpha', candidate: adoptionOf('test-assets', 'other') },
      }),
      'definition.candidate',
    ],
    [
      'execution',
      createCommand('alpha', { execution: adoptionOf('test-agent', 'other') }),
      'execution',
    ],
    [
      'entry contract',
      createCommand('alpha', { entryContract: adoptionOf('test-entry', 'other') }),
      'entryContract',
    ],
    [
      'environment of explicit modes',
      createCommand('alpha', {
        modes: {
          kind: 'explicit',
          value: { ...modesOf(), environment: adoptionOf('x', 'environment') },
        },
      }),
      'modes',
    ],
    [
      'tenant default source',
      createCommand('alpha', {
        modes: { kind: 'tenant-default', source: adoptionOf('x', 'tenant-defaults') },
      }),
      'modes',
    ],
  ])('a creation whose %s differs from its mapping entry is refused', async (_, command, field) => {
    const { value } = await withLiveTree(deployed(), services =>
      consumers(services).create(command),
    )
    expect(failureOf(value)).toMatchObject({ kind: 'invalid', field })
  })

  test('a creation for a session whose person changed how it asks is accepted with what that one has', async () => {
    const value = { ...modesOf('auto-drive'), permission: 'auto_permission' } as const
    const { value: made } = await withLiveTree(deployed(), services =>
      consumers(services).create(createCommand('alpha', { modes: { kind: 'explicit', value } })),
    )
    expect(made).toMatchObject({ ok: {} })
  })

  test('a creation that names the modes adoption of its entry is accepted', async () => {
    const { value } = await withLiveTree(deployed(), ({ mappings, source }) =>
      source.prepare(
        createCommand('alpha', {
          modes: { kind: 'tenant-default', source: modesAdoptionOf(mappings.modesFor('alpha')) },
        }),
      ),
    )
    expect('ok' in value).toBe(true)
  })

  test('a run start or reload with a candidate outside the table is refused', async () => {
    const { value } = await withLiveTree(deployed(), async ({ source }) => ({
      started: await source.prepare(startRunCommand(candidateOf('missing'))),
      reloaded: await source.prepare(reloadCommand(candidateOf('missing'))),
      otherRevision: await source.prepare(
        startRunCommand({ ...candidateOf('alpha'), revision: '2' }),
      ),
    }))
    for (const outcome of [value.started, value.reloaded, value.otherRevision])
      expect(failureOf(outcome)).toMatchObject({ kind: 'invalid', field: 'candidate' })
  })

  test('commands without a definition give no material and are not refused; a freeze carries its verdict', async () => {
    const verdict = {
      cause: 'tool-shape-lost',
      capability: 'wordcount',
      evidence: {
        owner: 'assets',
        record: 'tool-holding/t/wordcount',
        revision: 'r2',
        digest: 'sha256:d',
      },
    }
    const { value } = await withLiveTree(deployed(), async ({ source }) => {
      const outcomes = []
      for (const kind of ['completeInitialization', 'change', 'freeze'] as const)
        outcomes.push(
          await source.prepare({
            kind,
            input: { ...access, verdict },
          } as unknown as AdoptionEvidenceCommand),
        )
      return outcomes
    })
    const [initialization, change, freeze] = value
    expect([initialization, change]).toEqual([{ ok: [] }, { ok: [] }])
    expect(freeze).toMatchObject({
      ok: [{ owner: 'resident-adoption', participant: 'session-evidence' }],
    })
    expect(JSON.stringify(freeze)).toContain('wordcount')
  })

  test('the Agent face resolves a known adoption and refuses an unknown one without a reservation', async () => {
    const { value } = await withLiveTree(deployed(), async services => {
      const run = consumers(services)
      const unknown = await run.reserve(candidateOf('missing'))
      const writesAfterUnknown = run.agentReservations.length
      const known = await run.reserve(candidateOf('alpha'))
      return { unknown, writesAfterUnknown, known, reservations: run.agentReservations }
    })
    expect(failureOf(value.unknown)).toMatchObject({ kind: 'invalid', field: 'adoption' })
    expect(value.writesAfterUnknown).toBe(0)
    if (!('ok' in value.known)) throw new Error('expected a resolution')
    expect(value.reservations).toEqual(['alpha'])
    expect(value.known.ok).toMatchObject({
      definition: {
        category: 'AgentDefinition',
        type: 'master',
        summary: 'Works on what the person asks for.',
        name: 'alpha',
      },
      extensions: [],
    })
  })

  test('a malformed adoption is invalid', async () => {
    const { value } = await withLiveTree(deployed(), async ({ agent }) => ({
      malformed: await agent.resolve({ ...access, adoption: { owner: '' } as never }),
    }))
    expect(failureOf(value.malformed)).toMatchObject({ kind: 'invalid', field: 'adoption' })
  })
})

describe('what the deployment says of definitions is read once and checked at the entry', () => {
  test('a valid configuration starts both rows and nothing else is needed', async () => {
    const run = await serveRows(adoptionsConfig({ defaultDefinition: 'alpha' }))
    expect(run.result.exitCode).toBe(0)
    expect(run.state('agent-adoptions')).toMatchObject({ state: 'ACTIVE' })
    expect(run.state('adoption-sources')).toMatchObject({ state: 'ACTIVE' })
  })

  const { runtime } = adoptionsConfig()
  test.each([
    ['no runtime', {}, 'runtime'],
    ['a list of definitions', { ...adoptionsConfig(), mappings: [] }, 'mappings'],
    [
      'a mode value outside the set',
      { runtime: { ...runtime, modes: { ...modesOf(), permission: 'always' } } },
      'runtime.modes.permission',
    ],
    [
      'an empty default definition',
      { ...adoptionsConfig(), defaultDefinition: '' },
      'defaultDefinition',
    ],
  ])(
    '%s fails the row, names the missing or wrong field and blocks its consumer',
    async (_, config, path) => {
      const run = await serveRows(config)
      expect(run.result.exitCode).toBe(3)
      expect(run.result.accepting).toBe(false)
      const state = run.state('agent-adoptions')
      expect(state).toMatchObject({ state: 'FAILED' })
      expect(JSON.stringify(state?.['error'])).toContain(path)
      expect(run.state('adoption-sources')).toMatchObject({
        state: 'PENDING',
        blockedBy: ['agent-adoptions'],
      })
    },
  )

  test('the rejection names the field and never repeats the rejected value', async () => {
    const marker = 'MARKER-VALUE-4f9a'
    const run = await serveRows({
      runtime: { ...runtime, modes: { ...modesOf(), permission: marker } },
    })
    const output = JSON.stringify([run.records, run.stderr])
    expect(output).toContain('permission')
    expect(output).not.toContain(marker)
  })
})
