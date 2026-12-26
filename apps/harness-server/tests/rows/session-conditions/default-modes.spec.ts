import type { Modes } from '@omne-harness/session-contract'
import {
  modesAdoptionOf,
  type DefinitionMappingEntry,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { describe, expect, test } from 'vitest'
import { defaultModesOf, sessionConditionsRow } from '../../../src/rows/session-conditions/index.ts'
import { rowDeclarationOf } from '../../../src/row.ts'
import { serveProfile } from '../../../src/profile.ts'

const adoption = (name: string) => ({ owner: 'test', name, revision: '1', digest: `d:${name}` })

const modes: Modes = {
  permission: 'never',
  environment: adoption('environment'),
  collaboration: 'auto-drive',
}

const coding: DefinitionMappingEntry = {
  name: 'coding',
  candidate: adoption('coding@2'),
  execution: adoption('execution'),
  entryContract: adoption('entry'),
  modes,
}

/** What a deployment that runs every definition in these modes says of one. */
const modesIn = (now: Modes) => ({ modesFor: (name: string) => ({ name, modes: now }) })

const tenant = memoryAccess('tester').tenant

const ask = (now: Modes, source = modesAdoptionOf(coding), name = 'coding') =>
  defaultModesOf(modesIn(now))({
    tenant,
    session: 'session-1' as never,
    definition: { name, adopted: coding.candidate },
    source,
  })

describe('the tenant-default modes of a session', () => {
  test('the deployment that still stands for the named source gives its modes, with the adoption as basis', async () => {
    const answer = await ask(modes)
    const current = modesAdoptionOf(coding)
    expect(answer).toEqual({
      ok: {
        modes,
        basis: {
          owner: current.owner,
          record: current.name,
          revision: current.revision,
          digest: current.digest,
        },
      },
    })
  })

  test('the source of another definition is not the one of this name', async () => {
    expect(await ask(modes, modesAdoptionOf(coding), 'reviewer')).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })

  test('a default that changed since the creation is unavailable, not the current default', async () => {
    const changed: Modes = { ...modes, collaboration: 'co-work' }
    expect(await ask(changed)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

describe('the row declaration', () => {
  test('provides agentConditions and agentRunCancels and injects the four keys of the stubs table', () => {
    const declaration = rowDeclarationOf(sessionConditionsRow)
    expect(declaration?.implementation).toBe('real')
    const table = serveProfile().stubManifests.get('session-conditions' as never)
    expect([...(declaration?.manifest.injects ?? [])].sort()).toEqual(
      [...(table?.injects ?? [])].sort(),
    )
    expect(declaration?.manifest.provides).toEqual(['agentConditions', 'agentRunCancels'])
  })
})
