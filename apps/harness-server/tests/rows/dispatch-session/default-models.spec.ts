import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { DefinitionReading } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { brought, readingOf } from '../adoptions/definitions.ts'
import { releasedAdoptions, releasedDefinitions } from '../adoptions/released.ts'
import { defaultModelsOf } from '../../../src/rows/dispatch-session/calls.ts'

const released = await releasedDefinitions()
const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('fixture tenant')
const TENANT = parsed.value

const release = readingOf([], { config: releasedAdoptions, official: () => released })

describe('the default model of a definition, as the row that knows Session reads it for dispatch (C104)', () => {
  const defaultOf = (reading: DefinitionReading, name: string) =>
    defaultModelsOf(
      () => reading,
      async () => null,
    )(TENANT, name, 'session-1')

  it('is the one the definition names, or else the one of the deployment', async () => {
    expect(await defaultOf(release, 'coding')).toEqual('anthropic/claude-sonnet-5.6')
    expect(await defaultOf(release, 'general-purpose')).toEqual('openai/gpt-6-luna')
    const plain = readingOf([brought('plain')], {
      config: { initialModelSelection: { name: 'of/the-deployment' } },
    })
    expect(await defaultOf(plain, 'plain')).toEqual('of/the-deployment')
  })

  it('is none when neither names one', async () => {
    expect(await defaultOf(readingOf([brought('plain')]), 'plain')).toEqual(null)
  })

  it('cannot be read for a name the tenant does not see, without the mapping, or without the turn of the dispatcher', async () => {
    const reading = release
    expect(
      await defaultModelsOf(
        () => reading,
        async () => null,
      )(TENANT, 'nobody', 's'),
    ).toEqual(undefined)
    expect(
      await defaultModelsOf(
        () => undefined,
        async () => null,
      )(TENANT, 'coding', 's'),
    ).toEqual(undefined)
    expect(
      await defaultModelsOf(
        () => reading,
        async () => undefined,
      )(TENANT, 'coding', 's'),
    ).toEqual(undefined)
  })
})
