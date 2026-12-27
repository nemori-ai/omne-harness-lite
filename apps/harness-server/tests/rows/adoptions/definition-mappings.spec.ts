import { Context } from '@deepseek-ai/cordis'
import type { Adoption } from '@omne-harness/session-contract'
import type { AgentDefinition } from '@omne-harness/agent-contract'
import { fixtureTenant } from '../../entry/support.ts'
import { describe, expect, test } from 'vitest'
import {
  DefinitionMappingsService,
  contentDigest,
  definitionMappingsKey,
  mappedDefinitionFor,
  modesAdoptionOf,
  startableDefinitionFor,
  type DefinitionLookup,
  type DefinitionMappingEntry,
  type DefinitionMappings,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'

const adoption = (name: string, digest = `d-${name}`): Adoption => ({
  owner: 'test-owner',
  name,
  revision: '1',
  digest,
})

const entry = (
  name: string,
  patch: Partial<DefinitionMappingEntry> = {},
): DefinitionMappingEntry => ({
  name,
  candidate: adoption(name),
  execution: adoption('execution'),
  entryContract: adoption('entry-contract'),
  modes: {
    permission: 'never',
    environment: adoption('environment'),
    collaboration: 'co-work',
  },
  ...patch,
})

describe('contentDigest', () => {
  test('object key order does not change the digest, content does', () => {
    expect(contentDigest({ a: 1, b: { c: [1, 2], d: 'x' } })).toBe(
      contentDigest({ b: { d: 'x', c: [1, 2] }, a: 1 }),
    )
    expect(contentDigest({ a: 1 })).not.toBe(contentDigest({ a: 2 }))
    expect(contentDigest([1, 2])).not.toBe(contentDigest([2, 1]))
  })

  test('an absent member and an undefined member are the same content', () => {
    expect(contentDigest({ a: 1, b: undefined })).toBe(contentDigest({ a: 1 }))
  })
})

describe('modesAdoptionOf', () => {
  test('changing only a mode default changes the adoption digest', () => {
    const base = entry('alpha')
    const changed = entry('alpha', { modes: { ...base.modes, collaboration: 'auto-drive' } })
    expect(modesAdoptionOf(changed).digest).not.toBe(modesAdoptionOf(base).digest)
    expect(modesAdoptionOf(changed).name).toBe(modesAdoptionOf(base).name)
  })

  test('the same modes of two definitions differ by name', () => {
    expect(modesAdoptionOf(entry('alpha')).name).not.toBe(modesAdoptionOf(entry('beta')).name)
  })
})

describe('mappedDefinitionFor', () => {
  const asker = { tenant: fixtureTenant('a') }
  const answering = (lookup: DefinitionLookup) => ({ named: async () => lookup })
  const definition = { type: 'non-master' } as unknown as AgentDefinition
  const found = (mapped: DefinitionMappingEntry) =>
    answering({ kind: 'found', entry: mapped, side: { definition, references: [] } })

  test('a known name resolves to its own entry parts and the modes adoption, and nothing a creation does not take', async () => {
    const alpha = entry('alpha')
    expect(await mappedDefinitionFor(found(alpha), asker, 'alpha')).toEqual({
      candidate: alpha.candidate,
      execution: alpha.execution,
      entryContract: alpha.entryContract,
      tenantDefaults: modesAdoptionOf(alpha),
    })
  })

  test('whoever starts a session for a person is told its type too', async () => {
    const startable = await startableDefinitionFor(found(entry('alpha')), asker, 'alpha')
    expect(startable).toMatchObject({ type: 'non-master', candidate: entry('alpha').candidate })
  })

  test('an unknown name is undefined, and one that cannot be read is unavailable, not unknown', async () => {
    const absent = answering({ kind: 'absent', reason: 'no definition is named missing' })
    expect(await mappedDefinitionFor(absent, asker, 'missing')).toBeUndefined()
    const unread = answering({ kind: 'unavailable', diagnostic: 'the layer is down' })
    expect(await mappedDefinitionFor(unread, asker, 'alpha')).toBe('unavailable')
    expect(await startableDefinitionFor(absent, asker, 'missing')).toBeUndefined()
    expect(await startableDefinitionFor(unread, asker, 'alpha')).toBe('unavailable')
  })

  test('an initial model selection is passed on when the entry has one', async () => {
    const selection = {
      name: 'route',
      basis: { owner: 'o', record: 'r', revision: '1', digest: 'd' },
    }
    const mapped = await mappedDefinitionFor(
      found(entry('alpha', { initialModelSelection: selection })),
      asker,
      'alpha',
    )
    expect(mapped).toMatchObject({ initialModelSelection: selection })
  })
})

describe('DefinitionMappingsService', () => {
  class Provider extends DefinitionMappingsService {
    readonly identity = 'sha256:table'
    readonly defaultDefinition = 'alpha'
    brought = async () => undefined
    named = async () => ({ kind: 'absent', reason: 'not read here' }) as const
    adopted = async () => ({ kind: 'absent', reason: 'not read here' }) as const
    modesFor = (name: string) => entry(name)
  }

  test('the key is definitionMappings and a consumer reads what the provider gives', async () => {
    expect(definitionMappingsKey).toBe('definitionMappings')
    const root = new Context()
    new Provider(root)
    let seen: DefinitionMappings | undefined
    await root.plugin({
      name: 'consumer',
      inject: [definitionMappingsKey],
      apply(ctx: Context) {
        seen = ctx.definitionMappings
      },
    })
    expect(seen).toMatchObject({ identity: 'sha256:table', defaultDefinition: 'alpha' })
  })
})
