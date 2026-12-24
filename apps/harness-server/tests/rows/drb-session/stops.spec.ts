// @module-tag slow
// Opens a real SQLite storage with its worker threads, and again from the disk as each stop left it.
import { afterEach, describe, expect, it } from 'vitest'
import type { DrbId } from '@omne-harness/drb-contract'
import {
  ASKER,
  dropRoots,
  newRoot,
  openTwoStores,
  PERSON,
  SESSION,
  workspace,
  type TwoStores,
} from './two-stores.ts'

const roots: string[] = []
const open: TwoStores[] = []
async function opened(root: string): Promise<TwoStores> {
  roots.push(root)
  const world = await openTwoStores(root)
  open.push(world)
  return world
}
afterEach(async () => {
  await Promise.all(open.splice(0).map(world => world.close()))
  dropRoots(roots.splice(0))
})

const TWO = {
  title: 'Two places',
  purpose: '',
  scope: '',
  members: [
    { ref: workspace('wsp-one'), role: { name: 'one', purpose: '' } },
    { ref: workspace('wsp-two'), role: { name: 'two', purpose: '' } },
  ],
  request: 'make-two',
}

/** Two workspaces put into one DRB and the session made to use it: two operations, each a commit of its own. */
async function makeAndUse(world: TwoStores): Promise<DrbId> {
  const made = await world.services.manage.create(ASKER, PERSON, TWO)
  world.answer('create', made)
  if (made.kind !== 'done') throw new Error(JSON.stringify(made))
  const used = await world.services.use.use(ASKER, PERSON, SESSION, made.value.drb.id, 'use-two')
  world.answer('use', used)
  return made.value.drb.id
}

async function stopped() {
  const world = await opened(newRoot())
  await world.createSession()
  world.watch()
  const drb = await makeAndUse(world)
  expect(await world.standing()).toEqual({ selects: drb, open: [drb], unused: [] })
  return { drb, stops: world.stops }
}

const LEFT = 'selects none, leaves one that nobody uses'
const ATTACHED = 'selects it'

describe('two workspaces put into a DRB, then used by a session, with a stop after each commit and each answer', () => {
  // Without a note of what is still owed, nothing after the first commit is finished: DRB-23 and DRB-33 do not hold for these two operations.
  it('leaves a DRB nobody uses wherever the session had not selected it on disk, even after it answered', async () => {
    const { drb, stops } = await stopped()
    const found: string[] = []
    for (const { after, by, answered, root } of stops) {
      const again = await opened(root)
      expect((await again.catchUp()).kind).toBe('done')
      const { selects, open: standing, unused } = await again.standing()
      expect(standing).toEqual([drb])
      const how = selects === drb ? ATTACHED : LEFT
      expect(unused).toEqual(selects === drb ? [] : [drb])
      found.push(`${after}, ${by}, answered [${answered.join(', ')}]: ${how}`)
    }
    expect(found).toEqual([
      `drb.create, kill, answered []: ${LEFT}`,
      `drb.create, power cut, answered []: ${LEFT}`,
      `the answer of create, kill, answered [create: done]: ${LEFT}`,
      `the answer of create, power cut, answered [create: done]: ${LEFT}`,
      `drb.attach, kill, answered [create: done]: ${LEFT}`,
      `drb.attach, power cut, answered [create: done]: ${LEFT}`,
      `session, kill, answered [create: done]: ${ATTACHED}`,
      `session, power cut, answered [create: done]: ${LEFT}`,
      `drb.note, kill, answered [create: done]: ${ATTACHED}`,
      `drb.note, power cut, answered [create: done]: ${LEFT}`,
      `drb.attachEnd, kill, answered [create: done]: ${ATTACHED}`,
      `drb.attachEnd, power cut, answered [create: done]: ${LEFT}`,
      `the answer of use, kill, answered [create: done, use: done]: ${ATTACHED}`,
      `the answer of use, power cut, answered [create: done, use: done]: ${LEFT}`,
    ])
  })

  it('attaches the same one when both are asked again under their keys, wherever it stopped', async () => {
    const { drb, stops } = await stopped()
    for (const { root } of stops) {
      const again = await opened(root)
      expect(await makeAndUse(again)).toBe(drb)
      expect(await again.standing()).toEqual({ selects: drb, open: [drb], unused: [] })
    }
  })
})
