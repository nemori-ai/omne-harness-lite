import { describe, expect, it } from 'vitest'
import { NO_CONTRIBUTION, type DrbId, type OperationSpec } from '@omne-harness/drb-contract'
import { reason } from '@omne-harness/workspace-contract'
import { ASKER, INSTANCE, OTHER_INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

const DRB = 'drb_00000001' as DrbId
const WHOLE = member({ instance: INSTANCE })
const DRAFTS = member({ instance: INSTANCE, directory: 'docs/drafts' })

async function operationsOf(world: ReturnType<typeof workspaceWorld>, ref = DRAFTS) {
  const answer = await world.kind.operations(ref, ROLE, ASKER)
  if (answer.state !== 'supported') throw new Error(answer.reason)
  return new Map(answer.value.map(spec => [spec.name, spec] as const))
}
const named = (specs: Map<string, OperationSpec>, name: string) => {
  const spec = specs.get(name)
  if (spec === undefined) throw new Error(`no operation ${name}`)
  return spec
}

describe('recognising a workspace member', () => {
  it('finds a member the verification attaches, with the root it stands at', async () => {
    const world = workspaceWorld()
    expect(await world.kind.resolve(DRAFTS, ASKER)).toEqual({
      state: 'found',
      title: `ws-1 (${INSTANCE})`,
      describe: `目录 ${ROOT}/docs/drafts`,
    })
    expect(world.asked).toEqual([{ workspace: 'ws-1', instance: INSTANCE }])
  })

  it('answers not found alike for an instance not permitted and one that is not there', async () => {
    const world = workspaceWorld()
    world.verifies({ kind: 'not-permitted' })
    expect(await world.kind.resolve(WHOLE, ASKER)).toEqual({ state: 'not-found' })
    expect(await world.kind.availability(WHOLE, ASKER)).toEqual({
      state: 'unavailable',
      reason: 'no such workspace instance, or you may not see it',
    })
  })

  it('finds an unavailable instance and says what is missing and what to do', async () => {
    const world = workspaceWorld()
    world.verifies({ kind: 'instance-unavailable', reason: reason('offline') })
    expect(await world.kind.resolve(WHOLE, ASKER)).toEqual({
      state: 'found',
      title: `ws-1 (${INSTANCE})`,
      describe: '这个实例现在不在',
    })
    expect(await world.kind.availability(WHOLE, ASKER)).toEqual({
      state: 'missing',
      condition: 'the instance is not available: offline',
      next: 'make the instance available again, or name another instance of the workspace',
    })
  })

  it('answers basis unavailable when the verification cannot be had or throws', async () => {
    const world = workspaceWorld()
    world.verifies({ kind: 'unavailable', diagnostic: 'store down' })
    const down = { state: 'basis-unavailable', reason: 'store down' }
    expect(await world.kind.resolve(WHOLE, ASKER)).toEqual(down)
    expect(await world.kind.availability(WHOLE, ASKER)).toEqual(down)
    world.verifies(new Error('boom'))
    const threw = {
      state: 'basis-unavailable',
      reason: 'the workspace could not be asked: boom',
    }
    expect(await world.kind.resolve(WHOLE, ASKER)).toEqual(threw)
    expect(await world.kind.availability(WHOLE, ASKER)).toEqual(threw)
  })

  it('reads a scope that is not { instance, directory? } as naming nothing, and asks nobody', async () => {
    const world = workspaceWorld()
    const scopes = [
      undefined,
      'docs',
      null,
      [INSTANCE],
      {},
      { instance: 'not-an-instance' },
      { instance: INSTANCE, directory: 3 },
      { instance: INSTANCE, extra: true },
      { instance: INSTANCE, directory: '/etc' },
      { instance: INSTANCE, directory: '../up' },
      { instance: INSTANCE, directory: '.' },
      { instance: INSTANCE, directory: '' },
    ]
    for (const scope of scopes)
      expect(await world.kind.resolve(member(scope), ASKER)).toEqual({ state: 'not-found' })
    expect(world.asked).toEqual([])
  })
})

describe('operations of a workspace member', () => {
  it('hands find, list, read, create, replace, keep and versions to the file tool, all with an inside effect', async () => {
    const specs = await operationsOf(workspaceWorld())
    expect(
      [...specs.values()].map(spec => [spec.name, spec.target, spec.effect, spec.conditions]),
    ).toEqual([
      ['find', { tool: 'Files', command: 'find' }, 'internal', undefined],
      ['list', { tool: 'Files', command: 'list' }, 'internal', undefined],
      ['read', { tool: 'Files', command: 'read' }, 'internal', undefined],
      ['create', { tool: 'Files', command: 'write' }, 'internal', undefined],
      ['replace', { tool: 'Files', command: 'write' }, 'internal', ['expected_version']],
      ['keep', { tool: 'Files', command: 'write' }, 'internal', undefined],
      ['versions', { tool: 'Files', command: 'find' }, 'internal', undefined],
    ])
  })

  it('binds a path under the directory of the member and fills the write mode', async () => {
    const specs = await operationsOf(workspaceWorld())
    const at = `${ROOT}/docs/drafts`
    expect(named(specs, 'read').bind({ path: 'a/b.md', limit_bytes: 10 }, DRAFTS.scope)).toEqual({
      ok: true,
      arguments: { path: `${at}/a/b.md`, limit_bytes: 10 },
    })
    expect(named(specs, 'create').bind({ path: 'new.md', text: 'x' }, DRAFTS.scope)).toEqual({
      ok: true,
      arguments: { path: `${at}/new.md`, text: 'x', mode: 'create' },
    })
    expect(
      named(specs, 'replace').bind(
        { path: 'old.md', text: 'y', expected_version: 'v3' },
        DRAFTS.scope,
      ),
    ).toEqual({
      ok: true,
      arguments: { path: `${at}/old.md`, text: 'y', expected_version: 'v3', mode: 'replace' },
    })
    expect(named(specs, 'list').bind({}, DRAFTS.scope)).toEqual({
      ok: true,
      arguments: { path: at },
    })
    expect(
      named(specs, 'find').bind({ pattern: 'x', match: 'name', path: 'a' }, DRAFTS.scope),
    ).toEqual({ ok: true, arguments: { pattern: 'x', match: 'name', path: `${at}/a` } })
  })

  it('refuses a replace without the content version, a field it does not have, and a read without a path', async () => {
    const specs = await operationsOf(workspaceWorld())
    expect(named(specs, 'replace').bind({ path: 'a', text: 'y' }, undefined)).toEqual({
      ok: false,
      reason: 'replace needs expected_version',
    })
    expect(named(specs, 'read').bind({ path: 'a', mode: 'replace' }, undefined)).toEqual({
      ok: false,
      reason: 'read has no field mode',
    })
    expect(named(specs, 'read').bind({}, undefined)).toEqual({
      ok: false,
      reason: 'read needs path',
    })
    expect(named(specs, 'read').bind('a', undefined)).toEqual({
      ok: false,
      reason: 'the input is an object of named fields',
    })
  })

  it('refuses an absolute path, one that leaves by .., an empty one and the root itself', async () => {
    const read = named(await operationsOf(workspaceWorld()), 'read')
    const reasons = ['/etc/passwd', 'C:/x', '~/x', '../x', 'a/../../x', '', '.', 'a/..', 7].map(
      path => read.bind({ path }, DRAFTS.scope),
    )
    expect(reasons).toEqual([
      { ok: false, reason: 'path is absolute; give it relative to this member' },
      { ok: false, reason: 'path is absolute; give it relative to this member' },
      { ok: false, reason: 'path is absolute; give it relative to this member' },
      { ok: false, reason: 'path leaves this member by ..' },
      { ok: false, reason: 'path leaves this member by ..' },
      { ok: false, reason: 'path is empty' },
      { ok: false, reason: 'path names the root of this member itself' },
      { ok: false, reason: 'path names the root of this member itself' },
      { ok: false, reason: 'path is text' },
    ])
  })

  it('has no operations for a member not found or not available, and throws when it cannot ask', async () => {
    const world = workspaceWorld()
    world.verifies({ kind: 'not-permitted' })
    expect(await world.kind.operations(WHOLE, ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: 'no such workspace instance, or you may not see it',
    })
    world.verifies({ kind: 'instance-unavailable', reason: reason('offline') })
    expect(await world.kind.operations(WHOLE, ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: 'the instance is not available: offline',
    })
    world.verifies({ kind: 'unavailable', diagnostic: 'store down' })
    await expect(world.kind.operations(WHOLE, ROLE, ASKER)).rejects.toThrow('store down')
  })
})

describe('what a workspace member brings, its changes and its settling', () => {
  it('brings its root with the file scope the port gives, and the source of the instance', async () => {
    const world = workspaceWorld()
    world.reaches({ kind: 'read', value: { write: `${ROOT}/docs/drafts` } })
    expect(await world.kind.contributes(DRAFTS, ASKER)).toEqual({
      roots: [
        {
          directory: `${ROOT}/docs/drafts`,
          name: 'drafts',
          writable: true,
          scope: { write: `${ROOT}/docs/drafts` },
          within: ROOT,
        },
      ],
      layer: [
        {
          key: `workspace:ws-1:${INSTANCE}`,
          source: { kind: 'workspace', workspace: 'ws-1', instance: INSTANCE },
        },
      ],
    })
    expect(world.reached).toEqual([`${ROOT}/docs/drafts`])
    expect(world.instances).toEqual([ROOT])
  })

  it('gives two members of one instance the same source key, and another instance another', async () => {
    const world = workspaceWorld()
    const keys = await Promise.all(
      [WHOLE, DRAFTS, member({ instance: OTHER_INSTANCE })].map(async ref =>
        (await world.kind.contributes(ref, ASKER)).layer.map(each => each.key),
      ),
    )
    expect(keys).toEqual([
      [`workspace:ws-1:${INSTANCE}`],
      [`workspace:ws-1:${INSTANCE}`],
      [`workspace:ws-1:${OTHER_INSTANCE}`],
    ])
  })

  it('brings nothing for a member not found, and throws when the scope or the verification cannot be read', async () => {
    const world = workspaceWorld()
    world.verifies({ kind: 'not-permitted' })
    expect(await world.kind.contributes(WHOLE, ASKER)).toEqual(NO_CONTRIBUTION)
    world.verifies(world.attachable(ROOT))
    world.reaches({ kind: 'unavailable', diagnostic: 'setting unreadable' })
    await expect(world.kind.contributes(WHOLE, ASKER)).rejects.toThrow('setting unreadable')
    world.verifies(new Error('boom'))
    await expect(world.kind.contributes(WHOLE, ASKER)).rejects.toThrow(
      'the workspace could not be asked: boom',
    )
  })

  it('can only be queried for changes, has nothing to settle, and on waking says whether it could be read', async () => {
    const world = workspaceWorld()
    expect(await world.kind.changes(WHOLE, ASKER)).toEqual({
      state: 'query-only',
      how: 'list and read read it again; the workspace does not watch its directories',
    })
    for (const event of ['sleep', 'release', 'delete'] as const)
      expect(await world.kind.settle(WHOLE, event, DRB, ASKER)).toEqual({ state: 'done' })
    expect(world.asked).toEqual([])
    expect(await world.kind.settle(WHOLE, 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: true,
    })
    world.verifies({ kind: 'unavailable', diagnostic: 'the workspace row is not there' })
    expect(await world.kind.settle(WHOLE, 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: false,
      note: 'the workspace row is not there',
    })
  })
})
