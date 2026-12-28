import { describe, expect, it } from 'vitest'
import type { LoopDefinitions, ResolvedLoop } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { LIVE_LOOP, OFFICIAL_LOOP, resolveLoop } from '../src/official-loop/index.ts'

const access = { principal: 'p', tenant: 't' as never }
const held = (version: string): ResolvedLoop => ({
  ...OFFICIAL_LOOP,
  name: 'mine',
  version,
  definition: { ...OFFICIAL_LOOP.definition, name: 'mine' },
})

// Loop definitions that hold `mine` at one version, whatever version they are asked for.
function holding(version: string) {
  const asked: unknown[] = []
  const definitions: LoopDefinitions<string> = {
    resolve: async input => {
      asked.push({ name: input.name, version: input.version })
      return succeed(held(version))
    },
    facts: async () =>
      succeed({
        found: [],
        definitions: { kind: 'any' },
        modelKinds: { kind: 'any' },
        workflows: { kind: 'any' },
      }),
  }
  return { asked, definitions }
}

describe('resolving a loop by name (Agent SPEC「选与采用」)', () => {
  it('answers the official loop for `default` without asking the port', async () => {
    const { asked, definitions } = holding('1')
    expect(await resolveLoop(definitions, { ...access, name: 'default' })).toEqual({
      ok: OFFICIAL_LOOP,
    })
    expect(asked).toEqual([])
  })

  it('answers the official live loop for `live` without asking the port (C204)', async () => {
    const { asked, definitions } = holding('1')
    expect(await resolveLoop(definitions, { ...access, name: 'live' })).toEqual({ ok: LIVE_LOOP })
    expect(asked).toEqual([])
  })

  it('answers what the port holds for any other name', async () => {
    const { asked, definitions } = holding('7')
    expect(await resolveLoop(definitions, { ...access, name: 'mine' })).toEqual({ ok: held('7') })
    expect(asked).toEqual([{ name: 'mine', version: undefined }])
  })

  it('passes the failure of the port on', async () => {
    const failure = { kind: 'invalid', field: 'loop', reason: 'no loop definition is named mine' }
    const definitions = {
      resolve: async () => fail(failure),
      facts: async () => fail(failure),
    } as LoopDefinitions<string>
    expect(await resolveLoop(definitions, { ...access, name: 'mine', version: '1' })).toEqual({
      failure,
    })
  })
})

describe('fetching a loop at the version an execution pinned (D4)', () => {
  it('asks the port for that version and answers it', async () => {
    const { asked, definitions } = holding('1')
    const pinned = { ...access, name: 'mine', version: '1' }
    expect(await resolveLoop(definitions, pinned)).toEqual({ ok: held('1') })
    expect(asked).toEqual([{ name: 'mine', version: '1' }])
  })

  it('answers the basis unavailable when the port holds another version, not that other loop', async () => {
    const { definitions } = holding('2')
    expect(await resolveLoop(definitions, { ...access, name: 'mine', version: '1' })).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'loop-definitions',
        diagnostic: 'the adopted loop mine version 1 cannot be fetched (held now: 2)',
      },
    })
  })

  it('answers the official loop only at its own version', async () => {
    const { definitions } = holding('1')
    const own = { ...access, name: 'default', version: OFFICIAL_LOOP.version }
    expect(await resolveLoop(definitions, own)).toEqual({ ok: OFFICIAL_LOOP })
    const other = await resolveLoop(definitions, {
      ...access,
      name: 'default',
      version: 'sha256:0',
    })
    expect(other).toMatchObject({ failure: { kind: 'unavailable', owner: 'loop-definitions' } })
  })
})
