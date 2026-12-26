import { describe, expect, it } from 'vitest'
import { LOCKED, settled, sheet, WITH_PERSON, world } from './person-world.ts'

const GIVEN = { kind: 'given', value: null }
const LOOK = { why: 'look-first' }

describe('a window given to the person by a card', () => {
  it('is back for the call that waited, though the answer reached the card before that call went on', async () => {
    const { desktop, begun } = world()
    const { window, key } = await begun()
    const asked = { window: String(window), token: 'c1', returnAfterMs: null }
    expect(await desktop.give('mine', 's', asked)).toMatchObject({ value: { name: key } })
    await desktop.person.giveBack('mine', key, 'done')
    await desktop.person.replied('mine', { window: key, token: 'c1', heard: true })
    const back = { token: 'c1', answered: true, name: key }
    expect(await desktop.takeBack('mine', 's', back)).toEqual(GIVEN)
    expect(await desktop.takeBack('mine', 'other', back)).toMatchObject({
      refusal: { why: 'closed' },
    })
    await desktop.person.take('mine', key, null)
    expect(await desktop.takeBack('mine', 's', back)).toMatchObject({ refusal: WITH_PERSON })
  })
  it('has to be looked at again, for what the agent saw was before the person', async () => {
    const { desktop, act, begun } = world()
    const { window, key } = await begun()
    await desktop.give('mine', 's', { window: String(window), token: 'c1', returnAfterMs: null })
    await desktop.person.giveBack('mine', key, 'done')
    expect(await act(window)).toEqual(LOOK)
  })
  it('ends what another call of the same session is doing there', async () => {
    const { desktop, hands, act, begun } = world()
    const { window } = await begun()
    let giving: unknown
    hands.next = () => {
      hands.next = undefined
      giving = desktop.give('mine', 's', {
        window: String(window),
        token: 'c1',
        returnAfterMs: null,
      })
      return { kind: 'sent', kept: true }
    }
    const before = hands.did.length
    expect(await act(window)).toMatchObject({ stopped: 'taken' })
    expect(hands.did.length).toBe(before + 1)
    expect(await giving).toMatchObject({ kind: 'given' })
  })
})

describe('a window the person has', () => {
  it('is not let go of by the agent that is done with all it had', async () => {
    const { desktop, open, begun } = world()
    const { key } = await begun()
    await desktop.person.take('mine', key, null)
    expect(await desktop.done('mine', 's', null)).toMatchObject({ value: { released: 0 } })
    const kept = await open('Sheet')
    expect(kept).toEqual(WITH_PERSON)
    // Told by which name to wait for it, though this is the first it hears of the window since.
    const { window } = kept as { window: string }
    const asked = { window, token: 'c1', returnAfterMs: null }
    expect(await desktop.give('mine', 's', asked)).toMatchObject({ value: { name: key } })
    expect(await desktop.person.windows('mine')).toMatchObject({
      value: { windows: [{ window: key, scope: 's', hold: { holder: 'person' } }] },
    })
  })
  it('is theirs no more once the session has gone that had only looked at it', async () => {
    const { desktop, open } = world()
    await open()
    await desktop.person.take('mine', 'sheet#1|n7', null)
    expect(await desktop.release('s')).toBe(true)
    expect(await open('Sheet', 'other')).toMatch(/^w/u)
  })
  it('stands with the next one who keeps the account, though its agent had only looked at it', async () => {
    const { desktop, make, open } = world()
    await open()
    await desktop.person.take('mine', 'sheet#1|n7', null)
    desktop.end()
    const next = make('n')
    await next.begin()
    expect(await next.person.windows('mine')).toMatchObject({
      value: { windows: [{ window: 'sheet#1|n7', scope: 's', hold: { holder: 'person' } }] },
    })
  })
  it('is not taken to have closed for being on another desktop of the system', async () => {
    const { desktop, paper, time, begun } = world()
    const { key } = await begun()
    await desktop.person.lock('mine', { window: key })
    await desktop.person.take('mine', key, null)
    await desktop.person.lock('mine', { window: key })
    paper.apps[0]!.windows[0]!.onAnotherDesktop = true
    await time.pass(11_000)
    const listed = { value: { windows: [{ window: key, title: '', hold: { locked: true } }] } }
    expect(await desktop.person.windows('mine')).toMatchObject(listed)
    paper.apps[0]!.windows = []
    await time.pass(11_000)
    expect(await desktop.person.windows('mine')).toMatchObject({ value: { windows: [] } })
  })
  it('is told of to no agent: not by its title among others, nor when it came up while one was at work', async () => {
    const { desktop, paper, hands, act, open, begun } = world()
    const { window, key } = await begun()
    const other = sheet('Sheet', 'sheet#1', '6').windows[0]!
    paper.apps[0]!.windows.push(other)
    const theirs = 'sheet#1|n7'
    expect(key).toBe(theirs)
    await desktop.person.take('mine', theirs, null)
    expect(await open()).toEqual(WITH_PERSON)
    await desktop.person.giveBack('mine', theirs, 'done')
    const listed = (await open()) as unknown as { windows: { title: string; window: string }[] }
    expect(listed.windows.map(({ title }) => title)).toEqual(['Sheet 7', 'Sheet 6'])
    const allowed = { app: 'Sheet', class: 'ordinary', site: null } as const
    await desktop.open('mine', 's', { allowed, window: listed.windows[1]!.window })
    await desktop.person.take('mine', theirs, null)
    const free = String(await open())
    expect(free).toMatch(/^w/u)
    expect(free).not.toBe(window)
    hands.next = () => {
      hands.next = undefined
      paper.apps[0]!.windows.push(sheet('Secret', 'sheet#1', '5').windows[0]!)
      return { kind: 'sent', kept: true }
    }
    expect(await act(free)).toMatchObject({ change: { windows: [] } })
  })
})

describe('a stop', () => {
  it('put on an application while the one before it is still being taken off, stands', async () => {
    const { desktop, account, begun, act } = world()
    const { window } = await begun()
    const at = { app: 'sheet#1' }
    await desktop.person.lock('mine', at)
    const { lock } = account
    let lets: () => void = () => {}
    const held = new Promise<void>(done => (lets = done))
    Object.assign(account, {
      lock: async (...row: Parameters<typeof lock>) => (await held, lock(...row)),
    })
    const unlocking = desktop.person.unlock('mine', at)
    await settled()
    const locking = desktop.person.lock('mine', at)
    lets()
    expect(await unlocking).toEqual(GIVEN)
    expect(await locking).toEqual(GIVEN)
    expect(await act(window)).toEqual({ ...LOCKED, what: 'app' })
    expect(Object.keys(account.locks)).toHaveLength(1)
  })
  it('is off the disk for good, though its agent heard of it only while it was taken off', async () => {
    const { desktop, account, told, answers, begun } = world()
    await begun()
    answers.heard = 'not-told'
    await desktop.person.lock('mine', { app: 'sheet#1' })
    const { lock } = account
    Object.assign(account, {
      lock: async (...row: Parameters<typeof lock>) => {
        answers.heard = 'heard'
        const well = await lock(...row)
        await new Promise(done => setTimeout(done, 30))
        return well
      },
    })
    await desktop.person.unlock('mine', { app: 'sheet#1' })
    await settled()
    expect(told.length).toBeGreaterThan(0)
    expect(account.locks).toEqual({})
  })
  it('on everything is heard to be off by whoever looks on', async () => {
    const { desktop, guard, begun } = world()
    await begun()
    guard.press('all|1')
    await settled()
    let heard = 0
    desktop.person.onChange(() => (heard += 1))
    guard.lift()
    await settled()
    expect(heard).toBeGreaterThan(0)
    expect(await desktop.person.windows('mine')).toMatchObject({ value: { locked: false } })
  })
  it('that the disk never took is not said to stand by one who keeps the account no more', async () => {
    const { desktop, account, begun } = world()
    const { key } = await begun()
    Object.assign(account, { lock: async () => false, side: async () => false })
    const [one, app] = [
      desktop.person.lock('mine', { window: key }),
      desktop.person.lock('mine', { app: 'sheet#1' }),
    ]
    await settled()
    desktop.end()
    await expect(one).rejects.toThrow('not on the disk')
    await expect(app).rejects.toThrow('not on the disk')
  })
})
