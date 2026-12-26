import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DefinitionLookup } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { directoryServed } from '../../../src/rows/agent-adoptions/served-definitions.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { brought, candidateOf, readingOf, type Brought } from './definitions.ts'

const tenant = fixtureTenant('a')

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

/** A release whose `coding` definition says `text`: a new text is a new version of it. */
const coding = (text: string, summary = 'Works on code.') =>
  brought('coding', { summary, instructions: [{ id: 'instructions', text }] }, `sha256:${text}`)

const candidate = (text: string) => candidateOf('coding', `sha256:${text}`)

/** A deployment of one definition on the state `directory`, which has answered for it once. */
async function deploy(directory: string, definition: Brought) {
  const reading = readingOf([definition], { served: directoryServed(directory) })
  await reading.named({ tenant }, 'coding')
  return reading
}

const found = (lookup: DefinitionLookup) => {
  if (lookup.kind !== 'found') throw new Error(JSON.stringify(lookup))
  return lookup
}

describe('the definitions a deployment served, after a release changed them', () => {
  it('answers the exact candidate an execution adopted under the earlier release', async () => {
    const directory = await stateDirectory()
    const before = await deploy(directory, coding('First release.'))
    const adopted = found(await before.adopted({ tenant }, candidate('First release.')))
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
    expect(await reading.adopted({ tenant }, candidate('Never served.'))).toEqual({
      kind: 'absent',
      reason: 'the deployment brings no definition of this version, and brought none before',
    })
  })

  it('keeps one record per candidate, and the release that serves a candidate writes what it serves', async () => {
    const directory = await stateDirectory()
    await deploy(directory, coding('Same.'))
    await deploy(directory, coding('Same.'))
    expect(await readdir(directory)).toHaveLength(1)
    const again = await deploy(directory, coding('Same.', 'Works on code, now.'))
    expect(found(await again.adopted({ tenant }, candidate('Same.'))).side.definition.summary).toBe(
      'Works on code, now.',
    )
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
    expect(await later.adopted({ tenant }, candidate('Kept.'))).toMatchObject({
      kind: 'unavailable',
    })
    expect(await later.adopted({ tenant }, candidate('Misfiled.'))).toMatchObject({
      kind: 'unavailable',
    })
  })
})
