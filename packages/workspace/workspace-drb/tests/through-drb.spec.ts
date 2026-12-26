import { expect, it } from 'vitest'
import { createDrbServices } from '@omne-harness/drb'
import { createMemoryStore, fakePorts, kindsOf } from '@omne-harness/drb/testing'
import type { Actor, DrbId, Instant, Outcome } from '@omne-harness/drb-contract'
import { ASKER, INSTANCE, ROOT, member, workspaceWorld } from './world.ts'

const AGENT: Actor = { kind: 'agent', principal: 'p1', consumer: 'session-1' }
const valueOf = <T>(outcome: Outcome<T>): T => {
  if (outcome.kind !== 'done') throw new Error(`not done: ${JSON.stringify(outcome)}`)
  return outcome.value
}

it('works as a member of a DRB: shown usable, an operation bound to the file tool, and the root and source a session gets', async () => {
  const world = workspaceWorld()
  world.reaches({ kind: 'read', value: { read: ROOT, write: `${ROOT}/docs` } })
  const ports = fakePorts()
  const services = createDrbServices({
    store: createMemoryStore(),
    kinds: kindsOf({ workspace: world.kind }),
    ports: ports.ports,
    clock: { now: () => '2026-11-30T10:00:00.000Z' as Instant },
    mint: () => 'drb_00000001' as DrbId,
    kindTimeoutMs: 200,
  })
  const ref = member({ instance: INSTANCE, directory: 'docs' })
  const made = valueOf(
    await services.manage.create(ASKER, AGENT, {
      title: 'Site',
      purpose: 'the site',
      scope: '',
      members: [{ ref, role: { name: 'docs', purpose: 'the docs' } }],
      request: 'r1',
    }),
  )
  const id = made.drb.id
  const shown = valueOf(await services.manage.show(ASKER, id)).members ?? []
  expect(
    shown.map(each => [
      each.availability,
      'unsupported' in each.operations ? [] : each.operations.map(op => op.name),
    ]),
  ).toEqual([
    [{ state: 'ready' }, ['find', 'list', 'read', 'create', 'replace', 'keep', 'versions']],
  ])

  const done = valueOf(
    await services.operate.do(ASKER, AGENT, {
      drb: id,
      operation: 'docs.read',
      input: { path: 'index.md' },
      request: null,
    }),
  )
  expect(done.recalled).toBe(false)
  expect(ports.calls.map(call => [call.target, call.args])).toEqual([
    [{ tool: 'Files', command: 'read' }, { path: `${ROOT}/docs/index.md` }],
  ])
  const outside = await services.operate.do(ASKER, AGENT, {
    drb: id,
    operation: 'docs.read',
    input: { path: '../secrets' },
    request: null,
  })
  expect(outside).toEqual({
    kind: 'refused',
    refusal: {
      code: 'out-of-scope',
      reason: 'path leaves this member by ..',
      next: 'give what this operation takes, as show lists its parameters, and stay within what this member covers',
    },
  })

  const selection = valueOf(await services.selection.of(ASKER, id))
  const root = {
    directory: `${ROOT}/docs`,
    name: 'docs',
    writable: true,
    within: ROOT,
    scope: { read: ROOT, write: `${ROOT}/docs` },
  }
  expect(selection).toEqual({
    state: 'usable',
    revision: 1,
    members: made.drb.definition.members.map(({ id: at, ref, role }) => ({
      from: [at],
      within: id,
      ref,
      role,
      directory: true,
      gave: { state: 'given', roots: [root] },
    })),
    roots: [{ ...root, from: [made.drb.definition.members[0]!.id] }],
    layer: [
      {
        key: `workspace:ws-1:${INSTANCE}`,
        source: { kind: 'workspace', workspace: 'ws-1', instance: INSTANCE },
        from: [made.drb.definition.members[0]!.id],
      },
    ],
  })
})
