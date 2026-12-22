import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'
import type { DefinitionReading } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { buildTable } from '../../../src/rows/agent-adoptions/table.ts'
import { defaultModelsOf } from '../../../src/rows/dispatch-session/calls.ts'

const distribution = JSON.parse(
  readFileSync(new URL('../../../config/serve.distribution.json', import.meta.url), 'utf8'),
) as { rows: { id: string; config: { mappings: Record<string, unknown>[] } }[] }
const release = distribution.rows.find(row => row.id === 'agent-adoptions')?.config
if (release === undefined) throw new Error('the release has no agent-adoptions row')
const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('fixture tenant')
const TENANT = parsed.value

/** The definitions of a mapping as a tenant sees them: every entry of the table, by its name. */
async function readingOf(config: unknown): Promise<Pick<DefinitionReading, 'named'>> {
  const { mappings } = await buildTable(agentAdoptionsConfig.parse(config))
  return {
    async named(_asker, name) {
      const entry = mappings.byName(name)
      return entry === undefined
        ? { kind: 'absent', reason: 'unknown' }
        : ({ kind: 'found', entry } as never)
    },
  }
}

describe('the default model of a definition, as the row that knows Session reads it for dispatch (C104)', () => {
  it('is the route the release mapping starts a session of that definition on', async () => {
    const reading = await readingOf(release)
    const defaults = defaultModelsOf(
      () => reading,
      async () => null,
    )
    expect(await defaults(TENANT, 'coding', 'session-1')).toEqual('anthropic/claude-sonnet-5.6')
  })

  it('is none for a definition the mapping starts on no model', async () => {
    const mappings = release.mappings.map(entry => {
      if (entry['name'] !== 'coding') return entry
      const { initialModelSelection: _model, ...rest } = entry
      return rest
    })
    const reading = await readingOf({ ...release, mappings })
    const defaults = defaultModelsOf(
      () => reading,
      async () => null,
    )
    expect(await defaults(TENANT, 'coding', 'session-1')).toEqual(null)
  })

  it('cannot be read for a name the tenant does not see, without the mapping, or without the turn of the dispatcher', async () => {
    const reading = await readingOf(release)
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
