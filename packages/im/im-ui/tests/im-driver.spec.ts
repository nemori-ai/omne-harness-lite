import { afterEach, expect, it } from 'vitest'
import { ImDriver } from '../src/model/im-driver.ts'
import {
  accountOf,
  AT,
  exchangeOf,
  fakeClient,
  SLACK,
  succeeded,
  TENANT,
  turns,
} from './fixtures/client.ts'

const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach(stop => stop()))

async function watched() {
  const fake = fakeClient()
  const later: (() => void)[] = []
  const driver = new ImDriver({
    client: fake.client,
    tenant: TENANT,
    newId: () => 'op-1',
    schedule(_ms, run) {
      later.push(run)
      return () => void later.splice(later.indexOf(run), 1)
    },
  })
  const stop = driver.subscribe(() => {})
  stops.push(stop)
  await turns()
  return { ...fake, driver, later, stop }
}
const ids = (driver: ImDriver) => driver.getState().exchanges.map(({ id }) => id)

it('reads again at each frame, keeps what it read while it cannot, and stops with the last who looks', async () => {
  const { driver, script, streams, stop, later } = await watched()
  expect(driver.getState()).toMatchObject({ read: 'read', platforms: [SLACK] })
  script['list-exchanges'] = { outcome: 'basis-unavailable' }
  streams[0]!.push()
  await turns()
  expect([driver.getState().read, ids(driver)]).toEqual(['unavailable', ['e1']])
  stop()
  expect(streams[0]!.signal.aborted).toBe(true)
  await turns()
  expect(later).toEqual([])
})

it('pages back, and a frame in between loses nothing of what was paged to', async () => {
  const { driver, script, streams, asked } = await watched()
  script['list-exchanges'] = succeeded({ exchanges: [exchangeOf('e2')], before: 'm1' })
  streams[0]!.push()
  await turns()
  script['list-exchanges'] = succeeded({
    exchanges: [exchangeOf('e2'), exchangeOf('e1')],
    before: null,
  })
  await driver.readEarlier()
  expect(asked('list-exchanges').at(-1)?.['before']).toBe('m1')
  expect(ids(driver)).toEqual(['e2', 'e1'])
  const next = [exchangeOf('e3'), exchangeOf('e2')]
  script['list-exchanges'] = succeeded({ exchanges: next, before: 'm2' })
  streams[0]!.push()
  await turns()
  expect([ids(driver), driver.getState().before]).toEqual([['e3', 'e2', 'e1'], null])

  // A whole page came meanwhile: what lies between is not known, so it is paged to anew.
  script['list-exchanges'] = succeeded({ exchanges: [exchangeOf('e9')], before: 'm9' })
  streams[0]!.push()
  await turns()
  expect([ids(driver), driver.getState().before]).toEqual([['e9'], 'm9'])
})

it('asks for what was said only while it is shown, the earlier before the later, each once', async () => {
  const { driver, script, streams, asked } = await watched()
  expect(asked('read-exchange')).toEqual([])
  const said = (id: string) => ({ id, from: '小李', ours: false, text: id, at: AT })
  script['read-exchange'] = succeeded({ messages: [said('3'), said('4')], before: 'p' })
  await driver.showTalk('e1')
  script['read-exchange'] = succeeded({ messages: [said('1'), said('2')], before: null })
  await driver.showTalk('e1', 'p')
  script['read-exchange'] = succeeded({ messages: [said('4'), said('5')], before: 'p2' })
  streams[0]!.push()
  await turns()
  const talk = driver.getState().talks['e1']
  expect([talk?.messages.map(({ id }) => id), talk?.before]).toEqual([
    ['1', '2', '3', '4', '5'],
    null,
  ])
  driver.hideTalk('e1')
  const before = asked('read-exchange').length
  streams[0]!.push()
  await turns()
  expect(asked('read-exchange')).toHaveLength(before)
})

it('shows a move once it is made, and why it was not made where it was not', async () => {
  const { driver, script } = await watched()
  script['take-over'] = succeeded({ exchange: exchangeOf('e1', { state: 'taken' }) })
  await driver.move('e1', 'take-over')
  expect(driver.getState()).toMatchObject({
    moving: null,
    refused: null,
    exchanges: [{ state: 'taken' }],
  })
  const refusals: [string, object][] = [
    ['no-brief', { outcome: 'conflict', body: { reason: 'no-brief' } }],
    ['gone', { outcome: 'not-found', body: {} }],
    ['denied', { outcome: 'denied' }],
    ['not-done', { outcome: 'basis-unavailable' }],
    ['unknown', new Error('the line is gone')],
  ]
  for (const [why, answer] of refusals) {
    script['hand-back'] = answer as never
    await driver.move('e1', 'hand-back')
    expect(driver.getState().refused).toEqual({ exchange: 'e1', why })
  }
})

it('settles a lost answer of linking by what stands now', async () => {
  const { driver, script } = await watched()
  script['connect-platform'] = new Error('the line is gone')
  expect(await driver.connect('slack')).toEqual({ kind: 'connected', account: 'slack' })
  script['read-accounts'] = succeeded({ accounts: [], platforms: [SLACK] })
  expect(await driver.connect('slack')).toEqual({ kind: 'unknown' })
  script['connect-platform'] = succeeded({ account: '公司的' })
  expect(await driver.connect('slack')).toEqual({ kind: 'connected', account: '公司的' })
  expect(accountOf().account).toBe('slack')
})
