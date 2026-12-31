import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { originRef } from '@omne-harness/execution-environment-contract'
import { REACH_GATE, type FixedToolRequest } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import { givenInSandbox, reachingOf } from '../../../src/rows/tool-runtime/sandboxed-call.ts'

const SITE = 'a.example:443'
const REGISTRY = 'registry.example:443'
const definition = {
  kind: 'commands',
  name: 'Shell',
  gates: [
    { id: 'run', title: 'run', default: 'auto' },
    { id: REACH_GATE, title: 'reach', default: 'ask', targeted: true, known: [REGISTRY] },
  ],
  commands: [
    {
      name: 'execute',
      release: {
        gates: ['run', REACH_GATE],
        select: { field: 'outside', cases: [], given: REACH_GATE, otherwise: 'run' },
      },
    },
    { name: 'create_session', release: { gate: 'run' } },
  ],
}
const asked = (given: Readonly<{ command?: string; cwd?: unknown; releaseTarget?: string }> = {}) =>
  ({
    availability: { definition },
    command: given.command ?? 'execute',
    arguments: { effective: JSON.stringify({ params: { cwd: given.cwd } }) },
    ...(given.releaseTarget === undefined ? {} : { releaseTarget: given.releaseTarget }),
  }) as unknown as FixedToolRequest
type Directory = Parameters<typeof givenInSandbox>[1]
const directory = (given: object) => ({ path: null, roots: [], ...given }) as unknown as Directory

describe('the files of a command in a sandbox', () => {
  const files = (at: Directory, cwd?: unknown) => givenInSandbox(asked({ cwd }), at).files

  it('are those the call was pinned to, where they say what it may write', () => {
    const pinned = { read: ['/w'], write: ['/w/a'] }
    expect(files(directory({ files: pinned }))).toEqual(pinned)
    expect(files(directory({ path: '/w' }))).toEqual({ read: '/w', write: '/w' })
    expect(files(undefined)).toBeUndefined()
  })

  it('are all of the tree the person gave, where it works in a workspace that is not bounded', () => {
    const roots = [{ path: '/w', workspace: { id: 'w', instance: 'i' } }]
    expect(files(directory({ roots }))).toEqual({})
    expect(files(directory({ roots, files: { read: ['/r'] } }))).toEqual({ read: ['/r'] })
  })

  it('are only where it starts in no workspace, and nothing where that would give too much away', () => {
    const home = homedir()
    const bounded = directory({ files: { read: ['/r'] } })
    expect(files(bounded, '/srv/job')).toEqual({ read: ['/r'], write: '/srv/job' })
    expect(files(bounded, `${home}/job`)).toMatchObject({ write: `${home}/job` })
    for (const wide of ['/', home, dirname(home), '/etc', '/usr/local', undefined, 7])
      expect(files(bounded, wide)).toEqual({ read: ['/r'], write: [] })
  })
})

describe('what is open to a command from the beginning', () => {
  const opened = (releaseTarget?: string, command?: string) =>
    givenInSandbox(
      asked({ ...(releaseTarget && { releaseTarget }), ...(command && { command }) }),
      undefined,
    ).opened

  it('is the one destination it named and was let through to, a registry for the public internet alone', () => {
    expect(opened(SITE)).toMatchObject([{ destination: { key: SITE }, by: { kind: 'open' } }])
    expect(opened(SITE)[0]!.by).not.toHaveProperty('only')
    expect(opened(REGISTRY)).toMatchObject([{ by: { only: 'public' } }])
    expect(opened()).toEqual([])
    expect(opened('host')).toEqual([])
    const plain = { ...definition, gates: definition.gates.slice(0, 1) }
    const without = { ...asked({ releaseTarget: SITE }), availability: { definition: plain } }
    expect(givenInSandbox(without as never, undefined).opened).toEqual([])
  })
})

describe('what a connection nobody decided about is told', () => {
  const told = (command: string, service = true) =>
    reachingOf({
      identity: { sessionWork: async () => ({ kind: 'verified', principal: {} }) as never },
      requestOf: () => ({ tenant: {}, principal: {}, request: asked({ command }) }) as never,
      standing: () =>
        service ? ({ reaching: async () => ({ stands: 'asks' }) } as never) : undefined,
    })({ destination: { key: SITE }, origin: originRef('call') } as never)

  it('is shut, with how the call names it to have the person asked, or where the person sets it', async () => {
    expect(await told('execute')).toEqual({
      kind: 'shut',
      why: 'the user has to decide about this destination first',
      next: `make the call again with outside: "${SITE}", and the user is asked`,
    })
    expect(await told('create_session')).toMatchObject({
      kind: 'shut',
      next: `the user can let this tool connect to ${SITE} in the settings`,
    })
  })

  it('is not open where nobody could judge', async () => {
    expect(await told('execute', false)).toEqual({ kind: 'unavailable' })
  })

  it('is told by whoever looks at it first: why it stays shut, and how the call names it to have the person asked', async () => {
    const said = '没有放行：用户说过的话里没有依据。'
    const asking: unknown[] = []
    const looked = (stands: object) =>
      reachingOf({
        identity: {
          sessionWork: async () =>
            ({ kind: 'verified', principal: {}, session: 'session-1' }) as never,
        },
        requestOf: () => ({ tenant: {}, principal: {}, call: 'call-1', request: asked() }) as never,
        standing: () =>
          ({
            reaching: async (...given: unknown[]) => {
              asking.push(given.at(-1))
              return stands
            },
          }) as never,
      })({
        destination: { key: SITE },
        origin: originRef('call'),
        signal: new AbortController().signal,
      } as never)
    expect(await looked({ stands: 'allowed', by: 'review', isKnown: false })).toEqual({
      kind: 'open',
      because: 'another model looked at it first and let it through',
    })
    expect(await looked({ stands: 'denied', said })).toEqual({ kind: 'shut', why: said })
    expect(await looked({ stands: 'asks', said })).toEqual({
      kind: 'shut',
      why: said,
      next: `make the call again with outside: "${SITE}", and the user is asked`,
    })
    expect(asking).toHaveLength(3)
    expect(asking[0]).toMatchObject({
      session: 'session-1',
      raising: '["connection","call-1"]',
      signal: expect.any(AbortSignal),
    })
  })
})
