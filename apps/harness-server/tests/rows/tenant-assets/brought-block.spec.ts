import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { expect, it } from 'vitest'
import {
  broughtBlock,
  type BroughtBlockPorts,
} from '../../../src/rows/tenant-assets/brought-block.ts'
import type { TurnScope } from '../../../src/rows/tenant-assets/turn.ts'
import { fixtureTenant } from '../../entry/support.ts'

const asked = {
  principal: 'coordinator',
  tenant: fixtureTenant('a'),
  session: 'ses_1' as SessionId,
}
const KIND = {
  kind: 'skills',
  says: 'Read one first.',
  find: 'search with Skills',
  bounds: { things: 30, letters: 240, bytes: 6_000 },
  readers: ['Skills', 'Tools'],
} as const
const weekly = { name: 'weekly', asset: 'workspace/shared/skill/weekly' }
const inDrb = (key: string, revision = '1'): TurnScope => ({
  key,
  selected: { kind: 'drb', drb: 'drb_1', revision },
})
const workOf = (tools: readonly string[], run: string | null = 'run_1', revision = '1') =>
  ({
    creation: { workspace: null, drb: { drb: 'drb_1', basis: 'b' } },
    changes: [],
    revisions: { workspace: revision },
    run: run === null ? { kind: 'none' } : { kind: 'active', run },
    residents: tools.map(capability => ({ capability })),
  }) as never

function blockOf(over: Partial<BroughtBlockPorts> = {}) {
  const turns: unknown[] = []
  const block = broughtBlock(KIND, {
    attached: async () => ({ principal: 'session-work', instances: [], directory: undefined }),
    inTime: async (_tenant, work) => work,
    async brought(access, turn) {
      turns.push([access.principal, turn])
      return succeed({ things: [weekly], beyond: 2 })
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
    expect(w.turns).toEqual([['session-work', inDrb('run_1')]])
  }
})

it('works it out once for a turn of a session, again for the next one or when its selection changed, and again when it could not be read', async () => {
  const w = blockOf()
  const work = workOf(['Skills'])
  const first = await w.read(work)
  expect(await w.read(work)).toEqual(first)
  expect(w.turns).toHaveLength(1)
  await w.read(workOf(['Skills'], 'run_2'))
  expect(w.turns).toHaveLength(2)
  await w.read(workOf(['Skills'], 'run_2', '2'))
  expect(w.turns).toHaveLength(3)
  let isDown = true
  const failing = blockOf({
    brought: async () =>
      isDown ? fail('unknown' as const) : succeed({ things: [weekly], beyond: 0 }),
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
  const never = { ...(workOf(['Skills']) as object), creation: { workspace: null } } as never
  expect(await w.read(never)).toBeNull()
  expect(await w.read(workOf(['Skills'], null))).toBeNull()
  expect(w.turns).toEqual([])
})

it('what cannot be read now is not told as nothing', async () => {
  for (const over of [
    { attached: async () => null },
    { brought: async () => fail('unknown' as const) },
  ])
    expect(await blockOf(over).read(workOf(['Skills']))).toBeUndefined()
})

it('says of which workspace a thing is where several are attached, and only there', async () => {
  const at = (name: string) => ({ workspace: `wsp_${name}`, instance: `wsi_${name}`, name })
  const member = encodeURIComponent('workspace:wsp_house:wsi_house')
  const things = [{ name: 'weekly', asset: `workspace/${member}/shared/skill/weekly` }]
  const toldWith = async (names: readonly string[]) => {
    const instances = names.map(at)
    const w = blockOf({
      attached: async () => ({ principal: 'session-work', instances, directory: undefined }),
      brought: async () => succeed({ things, beyond: 0 }),
    })
    return w.read(workOf(['Skills']))
  }
  expect(await toldWith(['team', 'house'])).toMatchObject({
    skills: [{ name: 'weekly', from: 'house' }],
  })
  expect(await toldWith(['house'])).toMatchObject({ skills: [{ name: 'weekly' }] })
  expect(JSON.stringify(await toldWith(['house']))).not.toContain('from')
})
