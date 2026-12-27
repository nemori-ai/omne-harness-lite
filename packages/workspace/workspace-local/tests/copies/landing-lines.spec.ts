import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { dyingAt } from './lines.ts'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, BOB, filesOf, git, line, op, put, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

/** Of the landings asked for so far, those that still hold what they worked out. */
async function heldByLandings(...landings: readonly string[]) {
  const kept = join(here.base, 'kept')
  const store = (await readdir(kept)).find(name => name !== 'home')!
  const refs = await git(join(kept, store, 'store.git'), 'for-each-ref', '--format=%(refname)')
  return landings.filter(landing =>
    refs.includes(createHash('sha256').update(`landing ${landing}`).digest('hex')),
  )
}
const askedFor = async (pass: string): Promise<string> => {
  const { copies } = await lines.finish('fee', pass)
  const finished = copies.at(-1)?.finished
  if (finished?.kind !== 'waiting') throw new Error(JSON.stringify(finished))
  return finished.landing
}

it('holds nothing any more once it is over, wherever whoever did it stopped', async () => {
  for (let nth = 1; nth < 40; nth += 1) {
    await put(fee.directory, { 'src/cart.ts': withLine(2, `${nth}`) })
    const landing = await askedFor(`pass-${nth}`)
    const dying = dyingAt(here, nth)
    await lines.work(at, dying.landings)
    await lines.work(at)
    expect([nth, await heldByLandings(landing)]).toEqual([nth, []])
    if (!dying.isDead()) return
  }
  throw new Error('it never came to its end')
}, 120_000)

it('holds nothing when its copy is discarded, or when nothing is left to land', async () => {
  await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
  await put(root, { 'src/other.ts': 'theirs\n' })
  const landing = await askedFor('one')
  await lines.work(at)
  expect(await heldByLandings(landing)).toEqual([landing])
  await lines.finish('fee', 'again')
  await here.service.callAway(ALICE, line('fee'), op('again'))
  await put(fee.directory, { 'src/cart.ts': withLine(2, '2') })
  expect(await lines.finish('fee', 'two')).toMatchObject({
    copies: [{ finished: { kind: 'nothing-to-land' } }],
  })
  await lines.work(at)
  expect(await heldByLandings(landing)).toEqual([])

  await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
  await put(root, { 'src/other.ts': 'theirs again\n' })
  const another = await askedFor('three')
  await lines.work(at)
  expect(await heldByLandings(another)).toEqual([another])
  await here.service.discard(ALICE, fee.copy)
  await lines.work(at)
  expect(await heldByLandings(another)).toEqual([])
})

it('tells a line no more of another tenant than that somebody else was there', async () => {
  const grant = { operation: op('grant'), workspace: at.workspace, target: BOB.tenant }
  await here.governance.grantParticipation(ALICE, grant)
  const theirs = await here.build('theirs', [here.rootOf(at)], { by: BOB, name: '不该看见' })
  if (theirs.kind !== 'built') throw new Error(JSON.stringify(theirs))
  await put(theirs.roots[0]!.directory, { 'src/cart.ts': withLine(5, 'theirs') })
  const asked = { pass: op('theirs'), about: '也不该看见', run: 'theirs' }
  await here.service.finish(BOB, line('theirs'), asked)
  await lines.work(at)
  expect((await filesOf(root))['src/cart.ts']).toBe(withLine(5, 'theirs'))
  await put(fee.directory, { 'src/cart.ts': withLine(5, 'fee') })
  const answer = await lines.land('fee', at)
  expect(answer).toMatchObject({
    end: { rework: { clashes: [{ with: [{ kind: 'another-participant' }] }] } },
  })
  const [record] = await shop.landings()
  for (const secret of ['不该看见', '也不该看见', record!.landing, record!.tenant])
    expect(JSON.stringify(answer)).not.toContain(secret)
})

it('whoever governs the workspace sees where the copy of another tenant clashes, and no word of either side', async () => {
  const grant = { operation: op('grant'), workspace: at.workspace, target: BOB.tenant }
  await here.governance.grantParticipation(ALICE, grant)
  const theirs = await here.build('theirs', [here.rootOf(at)], { by: BOB, name: 'theirs' })
  if (theirs.kind !== 'built') throw new Error(JSON.stringify(theirs))
  const [{ copy, directory } = { copy: null, directory: '' }] = theirs.roots
  await put(root, { 'src/cart.ts': withLine(5, 'a secret of the source') })
  await put(directory, { 'src/cart.ts': withLine(5, 'a secret of theirs') })
  const asked = { pass: op('theirs'), about: 'it', run: 'run' }
  await here.service.finish(BOB, line('theirs'), asked)
  await lines.work(at)
  const look = async (by: typeof ALICE) => {
    const looked = await here.service.look(by, copy!)
    if (looked.kind !== 'read') throw new Error(looked.kind)
    return looked.places
  }
  const at5 = (lines: readonly string[]) => ({ line: 5, lines, more: 1 - lines.length })
  expect(await look(BOB)).toMatchObject([
    { sides: { own: at5(['a secret of theirs']), theirs: at5(['a secret of the source']) } },
  ])
  expect(await look(ALICE)).toEqual([
    {
      path: 'src/cart.ts',
      kind: 'same-lines',
      with: [],
      inCopy: 'both',
      sides: { own: at5([]), theirs: at5([]) },
    },
  ])
})
