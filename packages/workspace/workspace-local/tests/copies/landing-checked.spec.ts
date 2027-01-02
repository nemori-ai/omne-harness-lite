import { rename, rm } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createUpkeep } from '@omne-harness/workspace'
import type {
  CheckEnd,
  CheckWanted,
  CopyFinished,
  InstanceAt,
} from '@omne-harness/workspace-contract'
import { dyingAt } from './lines.ts'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, op, put, TERMS, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
const runs: CheckWanted[] = []
let answer: () => Promise<CheckEnd | null>
beforeEach(async () => {
  runs.length = 0
  answer = async () => ({ kind: 'passed' })
  shop = await smallShop({
    session: async wanted => {
      runs.push(wanted)
      const end = await answer()
      return end === null ? null : { end, ...(wanted.prepare !== null && { isPrepared: true }) }
    },
  })
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

const endOf = (finished: CopyFinished) => (finished.kind === 'ended' ? finished.end : finished)
const settings = (copies: object) => ({ '.omne/workspace.json': JSON.stringify({ copies }) })
const FEE = { 'src/cart.ts': withLine(2, 'fee') }

describe('a landing with a check', () => {
  beforeEach(() => put(fee.directory, { ...FEE, ...settings({ check: 'pnpm test' }) }))

  it('writes what was checked, by the command as it is about to be written', async () => {
    await put(root, { 'src/other.ts': 'other\n' })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      command: 'pnpm test',
      prepare: null,
      directory: fee.directory,
      timeoutMs: TERMS.checkMs,
    })
    expect(await shop.landings()).toMatchObject([
      { checked: { kind: 'passed', command: 'pnpm test' }, files: { count: 2 } },
    ])
    expect(await filesOf(root)).toMatchObject({ ...FEE, 'src/other.ts': 'other\n' })
  })

  it('is not sent back to look at what came in while its agent worked: the check says it', async () => {
    await put(root, { 'src/other.ts': 'other\n' })
    const { signal } = new AbortController()
    const took = await here.service.takeIn(ALICE, line('fee'), fee.copy, signal)
    expect(took).toMatchObject({ kind: 'took' })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
  })

  it('has what is written on this machine alone decide first', async () => {
    const local = { copies: { check: 'make check' } }
    await put(root, { '.omne.local/workspace.json': JSON.stringify(local) })
    await put(fee.directory, { '.omne.local/workspace.json': '{"copies":{"check":null}}' })
    await lines.land('fee', at)
    expect(runs.map(({ command }) => command)).toEqual(['make check'])
  })

  it('waits for it, and lets others go on once it takes too long', async () => {
    answer = async () => null
    await lines.finish('fee', 'one')
    const engine = here.landings()
    const steps = await lines.work(at, engine)
    const untilMs = here.clock.now + TERMS.checkMs + 60_000
    expect(steps.at(-1)).toEqual({ kind: 'waiting', untilMs })
    expect(await engine.due(5)).toEqual({ sources: [], nextMs: untilMs })
    here.clock.now = untilMs - 1
    expect((await lines.work(at, engine)).at(-1)?.kind).toBe('waiting')
    here.clock.now += 1
    expect(await lines.work(at, engine)).toEqual([{ kind: 'idle' }])
    expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
      end: { kind: 'called-away' },
    })
    answer = async () => ({ kind: 'passed' })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
  })

  it('goes back to the agent when it fails, and is over when it fails the same way again', async () => {
    answer = async () => ({ kind: 'failed', brief: null, said: '1 failed' })
    const rework = { kind: 'check-failed', command: 'pnpm test', brief: null, said: '1 failed' }
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'sent-back', rework })
    expect(endOf(await lines.land('fee', at))).toEqual({
      kind: 'stopped',
      stop: { kind: 'given-up', rework },
      landing: null,
    })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
    expect(await filesOf(root)).not.toMatchObject(FEE)
  })

  it('tells how long it waited for its turn and was checked, and what it was sent back for since the landing before', async () => {
    const takes = (ms: number, end: CheckEnd) => async () => {
      here.clock.now += ms
      return end
    }
    const figures = async () => {
      const { figuresOf } = createUpkeep(here.deps, {
        landings: here.landings(),
        closing: here.service,
        landed: here.service.landed,
      })
      const latest = (await shop.landings()).at(-1)!
      return figuresOf(fee.copy, latest.landing)
    }
    await lines.finish('fee', 'one')
    here.clock.now += 40
    answer = takes(300, { kind: 'failed', brief: null, said: '1 failed' })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'sent-back' })
    answer = takes(200, { kind: 'passed' })
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee, put right') })
    await lines.land('fee', at)
    expect(await figures()).toMatchObject({
      timesSentBack: 1,
      sentBackFor: { 'check-failed': 1 },
      written: { queuedMs: 40, checkingMs: 500 },
    })
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee, once more') })
    await lines.land('fee', at)
    expect(await figures()).toMatchObject({
      timesSentBack: 0,
      sentBackFor: {},
      written: { queuedMs: 0, checkingMs: 200 },
    })
  })

  it('is run anew on what would be written now: an answer on anything else is not taken for it', async () => {
    answer = async () => null
    await lines.finish('fee', 'one')
    await lines.work(at)
    const first = (await lines.finish('fee', 'one')).copies[0]!.finished
    if (first.kind !== 'waiting' || first.check === null) throw new Error(first.kind)
    const told = {
      copy: fee.copy,
      id: 'another',
      isPrepared: false,
      end: { kind: 'passed' },
    } as const
    await here.service.checked(ALICE, 'fee' as never, told)
    expect((await lines.work(at)).at(-1)?.kind).toBe('waiting')
    expect((await lines.finish('fee', 'one')).copies[0]!.finished).toEqual(first)
    await here.service.checked(ALICE, 'fee' as never, { ...told, id: first.check.id })
    await lines.work(at)
    expect(endOf((await lines.finish('fee', 'one')).copies[0]!.finished)).toMatchObject({
      kind: 'landed',
    })
  })

  it('has the copy prepared first only where what the project depends on changed since it last was', async () => {
    const copies = { check: 'pnpm test', prepare: 'pnpm install' }
    await put(fee.directory, { ...settings(copies), 'src/new.ts': '1\n' })
    await lines.land('fee', at)
    await put(fee.directory, { 'apps/web/package.json': '{"dependencies":{"zod":"4"}}' })
    await lines.land('fee', at)
    await put(fee.directory, { 'src/new.ts': '2\n' })
    await lines.land('fee', at)
    expect(runs.map(({ prepare }) => prepare)).toEqual([null, 'pnpm install', null])
  })

  it('that could not be run lands only with a reason, and says so', async () => {
    answer = async () => ({ kind: 'unchecked', reason: 'timed out' })
    const why = 'the server it needs is down'
    expect(endOf(await lines.land('fee', at))).toMatchObject({
      rework: { kind: 'unchecked', reason: 'timed out' },
    })
    expect(
      endOf(await lines.land('fee', at, undefined, { kind: 'unchecked', reason: why })),
    ).toMatchObject({ kind: 'landed' })
    expect(await shop.landings()).toMatchObject([{ checked: { kind: 'unchecked', reason: why } }])
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee again') })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ rework: { kind: 'unchecked' } })
  })

  it('is checked again when something wrote in the copy meanwhile, and goes back the second time', async () => {
    let writes = 0
    answer = async () => {
      await put(fee.directory, { 'src/log.txt': `${(writes += 1)}\n` })
      return { kind: 'passed' }
    }
    expect(endOf(await lines.land('fee', at))).toMatchObject({
      rework: { kind: 'still-changing', files: { first: ['src/log.txt'] } },
    })
    expect(runs).toHaveLength(2)
    expect(await filesOf(root)).not.toMatchObject(FEE)
  })

  it('goes back when the settings it is about to write cannot be read', async () => {
    await put(fee.directory, { '.omne/workspace.json': '{' })
    expect(endOf(await lines.land('fee', at))).toMatchObject({
      rework: { kind: 'settings-unreadable', file: '.omne/workspace.json' },
    })
  })
})

it('never writes marks that came into the copy after it said it was done', async () => {
  await put(fee.directory, FEE)
  await lines.finish('fee', 'one')
  await put(fee.directory, { 'src/price.ts': '<<<<<<< in this copy (fee)\na\n' })
  await lines.work(at)
  expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
    end: { rework: { kind: 'markers-left', files: { first: ['src/price.ts'] } } },
  })
  expect(await filesOf(root)).not.toMatchObject(FEE)
})

it('ends after as many times as the tenant says, however much the source goes on changing', async () => {
  await put(fee.directory, FEE)
  for (let times = 1; times < TERMS.giveUpAfter; times += 1) {
    await put(root, { 'src/other.ts': `${times}\n` })
    expect(endOf(await lines.land('fee', at))).toMatchObject({
      kind: 'sent-back',
      timesSentBack: times,
    })
  }
  await put(root, { 'src/other.ts': 'again\n' })
  expect(endOf(await lines.land('fee', at))).toMatchObject({
    kind: 'stopped',
    stop: { kind: 'given-up', rework: { kind: 'brought-in' } },
  })
})

describe('a source that cannot be reached', () => {
  beforeEach(() => put(fee.directory, FEE))

  it('ends the landing when it is gone, and the copy still can land once it is back', async () => {
    await rename(root, `${root}-away`)
    expect(endOf(await lines.land('fee', at))).toMatchObject({
      stop: { kind: 'source-gone', reason: 'not-found' },
    })
    await rename(`${root}-away`, root)
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
  })

  it('is asked again while it only cannot be read, and not for ever', async () => {
    let isAway = true
    const engine = here.landings({
      permits: {
        mayWrite: async () =>
          isAway ? { kind: 'unavailable', diagnostic: 'asleep' } : { kind: 'allowed' },
      },
    })
    await lines.finish('fee', 'one')
    expect(await lines.work(at, engine)).toEqual([{ kind: 'hindered', reason: 'asleep' }])
    here.clock.now += TERMS.awayMs - 1
    expect((await lines.work(at, engine)).at(-1)?.kind).toBe('hindered')
    here.clock.now += 1
    expect(await lines.work(at, engine)).toMatchObject([
      { kind: 'ended', end: { stop: { kind: 'source-away', reason: 'asleep' } } },
      { kind: 'idle' },
    ])
    isAway = false
    expect(endOf(await lines.land('fee', at, engine))).toMatchObject({ kind: 'landed' })
  })

  it('ends it when the tenant takes no part any more', async () => {
    await lines.finish('fee', 'one')
    here.authority.tenantIs(() => 'not-member')
    expect((await lines.work(at))[0]).toMatchObject({ end: { stop: { kind: 'not-permitted' } } })
    expect(await filesOf(root)).not.toMatchObject(FEE)
  })

  it.each([
    ['as far as it came', false, 1],
    ['all it was to write, for how far it came nobody can see any more', true, 2],
  ])('goes away for good while it is written: on record is %s', async (_, isStopped, count) => {
    await put(fee.directory, { 'src/new.ts': 'new\n' })
    if (isStopped) {
      await lines.finish('fee', 'one')
      await lines.work(at, dyingAt(here, 4, true).landings)
      await rename(root, `${root}-away`)
      await lines.work(at)
    } else {
      here.disk.hooks.after = async () => {
        delete here.disk.hooks.after
        await rename(root, `${root}-away`)
      }
      expect(endOf(await lines.land('fee', at))).toMatchObject({ stop: { kind: 'source-gone' } })
    }
    expect(await shop.landings()).toMatchObject([{ isPartly: true, files: { count } }])
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'unfinished' })
    await rename(`${root}-away`, root)
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
    expect(await filesOf(root)).toMatchObject({ ...FEE, 'src/new.ts': 'new\n' })
  })

  it('or a copy whose directory was removed', async () => {
    await lines.finish('fee', 'one')
    await rm(fee.directory, { recursive: true })
    expect((await lines.work(at))[0]).toMatchObject({ end: { stop: { kind: 'copy-gone' } } })
  })
})

describe('an attempt that is over', () => {
  beforeEach(() => put(fee.directory, FEE))
  const callAway = () => here.service.callAway(ALICE, 'fee' as never, op('one'))

  it('stops what is not on record, and the next one goes on in its turn', async () => {
    await lines.finish('fee', 'one')
    await callAway()
    expect(await lines.work(at)).toEqual([{ kind: 'idle' }])
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
    expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
      end: { kind: 'called-away' },
    })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
  })

  it('does not stop what is: it is written, and its record is there', async () => {
    await lines.finish('fee', 'one')
    here.disk.hooks.before = async () => {
      delete here.disk.hooks.before
      await callAway()
    }
    await lines.work(at)
    expect(await filesOf(root)).toMatchObject(FEE)
    expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
      end: { kind: 'landed' },
    })
  })
})

it('wakes whoever does the landings when a line says it is done, and answers it without looking again', async () => {
  await put(fee.directory, FEE)
  here.wanted.length = 0
  await lines.finish('fee', 'one')
  expect(here.wanted).toEqual([at.instance])
  await rename(fee.directory, `${fee.directory}-away`)
  expect((await lines.finish('fee', 'one')).copies[0]?.finished).toMatchObject({
    kind: 'waiting',
    ahead: 0,
  })
})

describe('a copy whose agent puts its landing off', () => {
  const putOff = { kind: 'put-off', reason: 'waits for the interface' } as const
  const stands = async () => {
    const now = await here.service.stands(ALICE, line('fee'))
    return now.kind === 'read' ? now.copies.map(({ putOff: why }) => why) : now
  }
  beforeEach(() => put(fee.directory, FEE))

  it('keeps every byte out of the source for that round alone, and says why', async () => {
    const before = await filesOf(root)
    expect(await lines.land('fee', at, undefined, putOff)).toEqual(putOff)
    expect(await filesOf(root)).toEqual(before)
    expect(await stands()).toEqual([putOff.reason])
    expect(await here.service.look(ALICE, fee.copy)).toMatchObject({
      copy: { stage: { kind: 'open', notYet: putOff.reason } },
    })
    expect(endOf(await lines.land('fee', at))).toMatchObject({ kind: 'landed' })
    expect(await stands()).toEqual([null])
    expect(await filesOf(root)).toMatchObject(FEE)
  })

  it('has nothing to put off once its copy is discarded', async () => {
    await here.service.discard(ALICE, fee.copy)
    expect(await here.service.say(ALICE, line('fee'), { ...putOff, run: 'one' })).toBe('no-copy')
  })
})

describe('a copy that waits for a person', () => {
  const WAITS = 'until it is handed over'
  const stands = async (of: string) => {
    const now = await here.service.stands(ALICE, line(of))
    return now.kind === 'read' ? now.copies.map(({ putOff }) => putOff) : now
  }
  const kept = async () => {
    const made = await here.copyOf('made', at, WAITS)
    await put(made.directory, FEE)
    return made
  }

  it('keeps every byte out of the source round after round, whatever its agent says, and says for whom it waits', async () => {
    const made = await kept()
    const before = await filesOf(root)
    const unchecked = { kind: 'unchecked', reason: 'no way to run it' } as const
    for (const said of [null, unchecked, null])
      expect(await lines.land('made', at, undefined, said)).toEqual({
        kind: 'put-off',
        reason: WAITS,
      })
    expect(await filesOf(root)).toEqual(before)
    expect(await stands('made')).toEqual([WAITS])
    expect(await here.service.look(ALICE, made.copy)).toMatchObject({
      copy: { stage: { kind: 'open', notYet: WAITS } },
    })
  })

  it('lands at the end of the next round once it is let, and of every one after that', async () => {
    const made = await kept()
    await lines.land('made', at)
    for (let times = 0; times < 2; times += 1)
      expect(await here.service.letLand(ALICE, line('made'))).toBe('let')
    expect(await stands('made')).toEqual([null])
    expect(endOf(await lines.land('made', at))).toMatchObject({ kind: 'landed' })
    expect(await filesOf(root)).toMatchObject(FEE)
    await put(made.directory, { 'src/more.ts': 'more\n' })
    expect(endOf(await lines.land('made', at))).toMatchObject({ kind: 'landed' })
  })

  it('tells whoever judges what may be written that a person let it, and says so of no other', async () => {
    const asked: boolean[] = []
    const permits = {
      mayWrite: async ({ isLet }: { isLet: boolean }) => {
        asked.push(isLet)
        return { kind: 'allowed' } as const
      },
    }
    await kept()
    await here.service.letLand(ALICE, line('made'))
    await lines.land('made', at, here.landings({ permits }))
    await put(fee.directory, { 'src/other.ts': 'other\n' })
    await lines.land('fee', at, here.landings({ permits }))
    await lines.land('fee', at, here.landings({ permits }))
    expect(asked).toEqual([true, false])
  })

  it('waits for nobody any more once a person goes on in it elsewhere, and is let by nobody who has none', async () => {
    const made = await kept()
    await here.service.continueWith(ALICE, made.copy, line('other'))
    expect(await here.service.letLand(ALICE, line('made'))).toBe('no-copy')
    expect(await stands('other')).toEqual([null])
    expect(endOf(await lines.land('other', at))).toMatchObject({ kind: 'landed' })
  })
})
