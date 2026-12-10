import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentAdoptionsConfig } from '../../../src/rows/agent-adoptions/config.ts'
import type { DefinitionLookup } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { createDefinitionReading } from '../../../src/rows/agent-adoptions/held-definitions.ts'
import { directoryServed } from '../../../src/rows/agent-adoptions/served-definitions.ts'
import { buildTable } from '../../../src/rows/agent-adoptions/table.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { adoptionOf, entryConfig, mappingConfig } from './support.ts'

const tenant = fixtureTenant('a')
const RELEASE = 'test-release'

const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true })
})

async function stateDirectory(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'served-definitions-')))
  directories.push(directory)
  return join(directory, 'served')
}

/** A release whose `coding` definition says `text`: a new text is a new candidate, as the release writes its digest. */
const coding = (text: string) =>
  entryConfig('coding', {
    candidate: adoptionOf(RELEASE, `coding-${text}`),
    definition: {
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on code.',
      name: 'coding',
      references: [],
      attributes: [],
      instructions: [{ id: 'instructions', text }],
    },
  })

/** A deployment of `entries` on the state `directory`, as the row starts it. */
async function deploy(directory: string, ...entries: Record<string, unknown>[]) {
  const config = agentAdoptionsConfig.parse(mappingConfig(...entries))
  const table = await buildTable(config)
  const served = directoryServed(directory)
  await served.keep(config.mappings)
  return createDefinitionReading({
    table,
    custom: undefined,
    layers: async () => undefined,
    served,
  })
}

const found = (lookup: DefinitionLookup) => {
  if (lookup.kind !== 'found') throw new Error(JSON.stringify(lookup))
  return lookup
}

describe('the definitions a deployment served, after a release changed them', () => {
  it('answers the exact candidate an execution adopted under the earlier release', async () => {
    const directory = await stateDirectory()
    const before = await deploy(directory, coding('First release.'))
    const adopted = found(
      await before.adopted({ tenant }, adoptionOf(RELEASE, 'coding-First release.')),
    )
    const after = await deploy(directory, coding('Second release.'))
    const kept = found(await after.adopted({ tenant }, adopted.entry.candidate))
    expect(kept.entry).toEqual(adopted.entry)
    expect(kept.side.definition.instructions).toEqual([
      { id: 'instructions', text: 'First release.' },
    ])
    expect(found(await after.named({ tenant }, 'coding')).side.definition.instructions).toEqual([
      { id: 'instructions', text: 'Second release.' },
    ])
  })

  it('answers a candidate no deployment on this state served as no adoption of it', async () => {
    const reading = await deploy(await stateDirectory(), coding('Only release.'))
    expect(await reading.adopted({ tenant }, adoptionOf(RELEASE, 'coding-Never served.'))).toEqual({
      kind: 'absent',
      reason:
        'the candidate is not a definition adoption of this deployment, nor of one it served before',
    })
  })

  it('keeps one record per candidate, and the release that serves a candidate writes what it serves', async () => {
    const directory = await stateDirectory()
    await deploy(directory, coding('Same.'))
    await deploy(directory, coding('Same.'))
    expect(await readdir(directory)).toHaveLength(1)
    const again = await deploy(directory, {
      ...coding('Same.'),
      definition: { ...(coding('Same.')['definition'] as object), summary: 'Works on code, now.' },
    })
    expect(
      found(await again.adopted({ tenant }, adoptionOf(RELEASE, 'coding-Same.'))).side.definition
        .summary,
    ).toBe('Works on code, now.')
  })

  it('answers unavailable, not absent, when a kept record cannot be read back as what was asked', async () => {
    const directory = await stateDirectory()
    await deploy(directory, coding('Kept.'))
    await deploy(directory, coding('Misfiled.'))
    const later = await deploy(directory, coding('Later.'))
    const files = new Map<string, string>()
    for (const name of await readdir(directory))
      files.set(name, await readFile(join(directory, name), 'utf8'))
    const named = (text: string) => [...files].find(([, body]) => body.includes(text))![0]
    await writeFile(join(directory, named('Kept.')), '{"not":')
    await writeFile(join(directory, named('Misfiled.')), files.get(named('Later.'))!)
    expect(await later.adopted({ tenant }, adoptionOf(RELEASE, 'coding-Kept.'))).toMatchObject({
      kind: 'unavailable',
    })
    expect(await later.adopted({ tenant }, adoptionOf(RELEASE, 'coding-Misfiled.'))).toMatchObject({
      kind: 'unavailable',
    })
  })
})
