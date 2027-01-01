import { capabilityId } from '@omne-harness/assets'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import type { CatalogEntry } from '@omne-harness/skill-contract'
import { expect, it } from 'vitest'
import {
  broughtSkillsBlock,
  type BroughtBlockPorts,
} from '../../../src/rows/skills/brought-block.ts'
import { fixtureTenant } from '../../entry/support.ts'

const asked = {
  principal: 'coordinator',
  tenant: fixtureTenant('a'),
  session: 'ses_1' as SessionId,
}
const weekly = (): CatalogEntry => {
  const id = capabilityId('skill', 'weekly')
  if (!id.ok) throw new Error('weekly')
  return { kind: 'adopted', capability: id.id, name: 'weekly' as never, dependencies: [] }
}
const workOf = (tools: readonly string[], hasWorkspace = true) =>
  ({
    creation: { workspace: hasWorkspace ? 'wsp_1' : null },
    changes: [],
    residents: tools.map(capability => ({ capability })),
  }) as never

function blockOf(over: Partial<BroughtBlockPorts> = {}) {
  const turns: unknown[] = []
  const block = broughtSkillsBlock({
    attached: async () => ({ principal: 'session-work', instances: [], directory: undefined }),
    turn: async () => ({ key: 'run_1', drb: 'drb_1' }),
    inTime: async (_tenant, work) => work,
    async brought(access, turn) {
      turns.push([access.principal, turn])
      return succeed({ entries: [weekly()], beyond: 2 })
    },
    ...over,
  })
  const read = (work: never, session = asked.session) => block.read({ ...asked, session }, work)
  return { read, turns }
}

it('tells what the turn of the session brings, asked as the session, to an agent that can read Skills', async () => {
  for (const tool of ['Skills', 'Tools']) {
    const w = blockOf()
    expect(await w.read(workOf(['Files', tool]))).toMatchObject({
      skills: [{ name: 'weekly' }],
      more: { skills: 2 },
    })
    expect(w.turns).toEqual([['session-work', { key: 'run_1', drb: 'drb_1' }]])
  }
})

it('works it out once for a turn of a session, again for the next one, and again when it could not be read', async () => {
  let at: { key: string } = { key: 'run_1' }
  const w = blockOf({ turn: async () => at })
  const work = workOf(['Skills'])
  const first = await w.read(work)
  expect(await w.read(work)).toEqual(first)
  expect(w.turns).toHaveLength(1)
  at = { key: 'run_2' }
  await w.read(work)
  expect(w.turns).toHaveLength(2)
  let isDown = true
  const failing = blockOf({
    brought: async () =>
      isDown ? fail('unknown' as const) : succeed({ entries: [weekly()], beyond: 0 }),
  })
  expect(await failing.read(work)).toBeUndefined()
  isDown = false
  expect(await failing.read(work)).toMatchObject({ skills: [{ name: 'weekly' }] })
})

it('keeps what it worked out for a bounded number of sessions, the latest ones', async () => {
  const w = blockOf()
  const work = workOf(['Skills'])
  for (let at = 0; at <= 512; at += 1) await w.read(work, `ses_${String(at)}` as SessionId)
  expect(w.turns).toHaveLength(513)
  await w.read(work, 'ses_512' as SessionId)
  expect(w.turns).toHaveLength(513)
  await w.read(work, 'ses_0' as SessionId)
  expect(w.turns).toHaveLength(514)
})

it('asks for nothing when the agent cannot read Skills, never had a workspace, or is in no turn', async () => {
  const w = blockOf()
  expect(await w.read(workOf(['Files']))).toBeNull()
  expect(await w.read(workOf(['Skills'], false))).toBeNull()
  const idle = blockOf({ turn: async () => null })
  expect(await idle.read(workOf(['Skills']))).toBeNull()
  expect([...w.turns, ...idle.turns]).toEqual([])
})

it('what cannot be read now is not told as nothing', async () => {
  for (const over of [
    { attached: async () => null },
    { turn: async () => undefined },
    { brought: async () => fail('unknown' as const) },
  ])
    expect(await blockOf(over).read(workOf(['Skills']))).toBeUndefined()
})
