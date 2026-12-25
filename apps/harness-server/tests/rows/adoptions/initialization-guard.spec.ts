import { tenantCodec } from '@omne-harness/legal-identity'
import { contentDigest } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import {
  INITIALIZATION_PROTOCOL,
  decide,
  type AdoptionEvidenceCommand,
  type GuardCommand,
} from '@omne-harness/session-contract'
import { operationId, testingIntakeGuards } from '@omne-harness/session-contract/testing'
import { describe, expect, test } from 'vitest'
import { adoptionOf } from './definitions.ts'
import {
  access,
  createCommand,
  deployed,
  factsOf,
  firstCreationEntryObjects,
  plainOf,
  withLiveTree,
} from './support.ts'

type Plain = Record<string, unknown>
type Create = Extract<AdoptionEvidenceCommand, { kind: 'create' }>

const tenantText = (() => {
  const encoded = tenantCodec.encode(access.tenant)
  if (!encoded.ok) throw new Error('the fixture tenant is not minted')
  return encoded.value
})()

function treeOf(plain: unknown): GuardCommand['facts'] {
  if (plain === null || plain === undefined) return { kind: 'null' }
  if (typeof plain === 'string') return { kind: 'string', value: plain }
  if (typeof plain === 'boolean') return { kind: 'boolean', value: plain }
  if (typeof plain === 'number') return { kind: 'number', lexeme: String(plain) }
  if (Array.isArray(plain)) return { kind: 'array', items: plain.map(treeOf) }
  return {
    kind: 'object',
    entries: Object.entries(plain as Plain).map(([key, value]) => ({ key, value: treeOf(value) })),
  }
}

async function prepared(command: Create, definitions = deployed()) {
  const { name } = command.input.creation.definition
  const { value } = await withLiveTree(definitions, async ({ mappings, source }) => ({
    outcome: await source.prepare(command),
    identity: mappings.identity,
    read: await mappings.named({ tenant: access.tenant }, name),
  }))
  if (!('ok' in value.outcome)) throw new Error(`expected material: ${JSON.stringify(value)}`)
  if (value.read.kind !== 'found') throw new Error(JSON.stringify(value.read))
  return { guards: value.outcome.ok, identity: value.identity, entry: value.read.entry }
}

const decided = (command: Create, guards: readonly GuardCommand[]) =>
  decide(null, command, [...guards, ...testingIntakeGuards(command)], null, { compaction: null })

describe('the create material is the initialization guard of Session', () => {
  test('create gives exactly one guard: the initialization protocol, bound to the command, no results', async () => {
    const command = createCommand('alpha')
    const { guards } = await prepared(command)
    expect(guards).toHaveLength(1)
    const guard = guards[0]!
    expect(guard).toMatchObject({
      owner: 'session-initialization',
      participant: 'session-evidence',
      protocol: INITIALIZATION_PROTOCOL,
    })
    expect(factsOf(guard)).toMatchObject({
      version: 1,
      command: 'create',
      binding: {
        tenant: tenantText,
        session: access.session,
        operation: operationId('op-1'),
        createOperation: operationId('op-1'),
      },
      results: [],
    })
    expect(plainOf(factsOf(guard)['input'])).toMatchObject({
      tenant: tenantText,
      session: access.session,
      operation: operationId('op-1'),
      creation: { definition: { name: 'alpha' }, workspace: null },
    })
  })

  test('the initial adoption is the mapping entry: its candidate, its digest as the source, the table as the boundary, no resident tools', async () => {
    const { guards, identity, entry } = await prepared(createCommand('alpha'))
    const facts = factsOf(guards[0]!)
    expect(facts['initialAdoption']).toMatchObject({
      definitionName: 'alpha',
      candidate: entry.candidate,
      adopted: entry.candidate,
      source: { owner: '@omne-harness/harness-server', digest: contentDigest(entry) },
      boundary: { owner: '@omne-harness/harness-server', digest: identity },
      residentBindings: [],
      newResidents: [],
    })
    const initial = facts['initialAdoption'] as Plain
    const capabilities = initial['capabilities'] as Plain
    const inputSnapshot = initial['inputSnapshot'] as Plain
    expect(plainOf(capabilities['value'])).toMatchObject({
      name: 'alpha',
      candidate: entry.candidate,
    })
    expect(plainOf(inputSnapshot['value'])).toEqual({ definition: 'alpha' })
  })

  test('a creation without sources has an empty plan and empty requirements', async () => {
    const command = createCommand('alpha')
    const { guards } = await prepared(command)
    expect(factsOf(guards[0]!)).toMatchObject({ plan: [], requirements: [] })
    expect(decided(command, guards)).toMatchObject({ kind: 'entries' })
  })

  test('the Session core accepts the guard for the command it was prepared for', async () => {
    const command = createCommand('alpha')
    const { guards } = await prepared(command)
    const decision = decided(command, guards)
    expect(decision).toMatchObject({ kind: 'entries' })
  })

  test.each([
    [
      'no initialization guard',
      (): readonly GuardCommand[] => [],
      'exactly one initialization guard is required',
    ],
    [
      'the guard re-owned',
      (guard: GuardCommand): readonly GuardCommand[] => [{ ...guard, owner: 'definition-mapping' }],
      'exactly one initialization guard is required',
    ],
    [
      'the initial adoption naming another candidate',
      (guard: GuardCommand): readonly GuardCommand[] => {
        const facts = factsOf(guard)
        const initial = facts['initialAdoption'] as Plain
        const other = adoptionOf('test-assets', 'other')
        return [
          {
            ...guard,
            facts: treeOf({
              ...facts,
              initialAdoption: { ...initial, candidate: other, adopted: other },
            }),
          },
        ]
      },
      'initialization cannot change the original definition adoption',
    ],
  ])('Session refuses a create with %s', async (_, tamper, reason) => {
    const command = createCommand('alpha')
    const { guards } = await prepared(command)
    expect(decided(command, tamper(guards[0]!))).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'initialization', reason },
    })
  })

  test('a guard prepared for one command does not let another command through', async () => {
    const { guards } = await prepared(createCommand('alpha'))
    const other: Create = {
      ...createCommand('alpha'),
      input: { ...createCommand('alpha').input, operation: 'op-2' as never },
    }
    expect(decided(other, guards)).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'initialization' },
    })
  })

  test.each([
    [
      'initialization sources',
      createCommand('alpha', {
        initialization: {
          sources: [
            {
              kind: 'execution-adoption',
              item: 'prepare',
              owner: 'test-agent',
              protocol: adoptionOf('test-agent', 'preparation'),
            },
          ],
          results: [],
        },
      }),
      'initialization',
    ],
    [
      'resident tools',
      createCommand('alpha', {
        residentAdoption: { residents: [], keys: [{ capability: 'tool', key: 'k' as never }] },
      }),
      'residentAdoption',
    ],
  ])(
    'a creation that declares %s gets no guard: the mapping holds none',
    async (_, command, field) => {
      const { value } = await withLiveTree(
        deployed(),
        ({ source }) => source.prepare(command, access),
        { entryObjects: firstCreationEntryObjects },
      )
      expect(value).toMatchObject({ failure: { kind: 'invalid', field } })
    },
  )

  test('a creation that declares initialization sources and whose original cannot be read gets no guard: unavailable', async () => {
    const command = createCommand('alpha', {
      initialization: {
        sources: [
          {
            kind: 'execution-adoption',
            item: 'prepare',
            owner: 'test-agent',
            protocol: adoptionOf('test-agent', 'preparation'),
          },
        ],
        results: [],
      },
    })
    const { value } = await withLiveTree(deployed(), async ({ source }) => [
      await source.prepare(command),
      await source.prepare(command, access),
    ])
    expect(value).toMatchObject([
      { failure: { kind: 'unavailable', owner: 'session.context' } },
      { failure: { kind: 'unavailable', owner: 'sessionPrincipalBindings' } },
    ])
  })
})
