import { expect, it } from 'vitest'
import { LineDriver } from '../src/model/line-driver.ts'
import { NextSession } from '../src/model/next.ts'
import { fakeClient, LINE, read, SESSION, TENANT, turns } from './fixtures/client.ts'

function driven(line: Parameters<typeof fakeClient>[0] = LINE) {
  const fake = fakeClient(line)
  const later: (() => void)[] = []
  const driver = new LineDriver({
    client: fake.client,
    tenant: TENANT,
    session: SESSION,
    newId: () => 'op-1',
    schedule: (_delay, run) => {
      later.push(run)
      return () => void later.splice(later.indexOf(run), 1)
    },
  })
  const named = (name: string) => fake.calls.filter(([each]) => each === name)
  return { ...fake, driver, later, named }
}
const word = (no: number) => ({
  id: `W${String(no)}`,
  says: String(no),
  opening: false,
  became: null,
})

it('reads when somebody listens, again at each change, and stops with the last of them', async () => {
  const { driver, streams, named } = driven()
  expect(driver.getState()).toEqual({ read: 'loading', line: null, said: null })
  const stops = [driver.subscribe(() => {}), driver.subscribe(() => {})]
  await turns()
  expect(driver.getState()).toMatchObject({ read: 'read', line: LINE })
  streams[0]!.push()
  await turns()
  expect([streams.length, named('read-line').length]).toEqual([1, 2])
  stops[0]!()
  stops[0]!()
  expect(streams[0]!.signal.aborted).toBe(false)
  stops[1]!()
  expect(streams[0]!.signal.aborted).toBe(true)
})

it('keeps what it read while it cannot read, says so, and comes back by itself', async () => {
  const { driver, script, streams, later } = driven()
  driver.subscribe(() => {})
  await turns()
  script.read = { outcome: 'basis-unavailable' }
  streams[0]!.push()
  await turns()
  expect(driver.getState()).toMatchObject({ read: 'unavailable', line: LINE })
  streams[0]!.end()
  await turns()
  script.read = read(null)
  later[0]!()
  await turns()
  expect(driver.getState()).toMatchObject({ read: 'read', line: null })
})

it('reads once where the frames do not come, tries them again only while somebody listens, and is let go of whole', async () => {
  const { driver, streams, later, named } = driven()
  const stop = driver.subscribe(() => {})
  streams[0]!.end()
  await turns()
  expect([driver.isHeld(), later.length]).toEqual([true, 1])
  const before = named('read-line').length
  later[0]!()
  await turns()
  expect([streams.length, named('read-line').length]).toEqual([2, before + 1])
  stop()
  await turns()
  expect([driver.isHeld(), streams[1]!.signal.aborted, streams.length]).toEqual([false, true, 2])
  const again = driver.subscribe(() => {})
  await turns()
  streams[2]!.end()
  await turns()
  expect(later).toHaveLength(2)
  again()
  expect(later).toHaveLength(1)
})

it('opens as one named operation and shows what stands after it', async () => {
  const { driver, script, named } = driven(null)
  script.read = read(LINE)
  expect(await driver.open()).toEqual({ kind: 'opened', handoffs: 'lifted' })
  expect(named('open-line')[0]?.[1]).toEqual({
    tenant: TENANT,
    session: SESSION,
    operation: 'op-1',
  })
  expect(driver.getState().line).toEqual(LINE)
})

it.each([
  [{ outcome: 'conflict', body: { reason: 'archived' } }, null, { kind: 'archived' }],
  [{ outcome: 'denied' }, null, { kind: 'denied' }],
  [{ outcome: 'basis-unavailable' }, null, { kind: 'not-sent' }],
  [{ outcome: 'unknown' }, null, { kind: 'unknown' }],
  [new Error('gone'), LINE, { kind: 'opened', handoffs: 'unknown' }],
] as const)(
  'an answer of %j with %j standing after it is told as it is',
  async (answer, line, told) => {
    const { driver, script } = driven()
    script.open = answer
    script.read = read(line)
    expect(await driver.open()).toEqual(told)
  },
)

it('reads the words only once they are asked for, then page by page, and the latest again at each change', async () => {
  const { driver, script, streams, named } = driven()
  driver.subscribe(() => {})
  await turns()
  expect(named('list-said')).toEqual([])
  script.said = { outcome: 'succeeded', body: { said: [word(4), word(3)], before: 3 } }
  await driver.showEarlier()
  const reading = driver.showSaid()
  expect(driver.getState().said).toMatchObject({ said: [], isReading: true, failed: false })
  await reading
  await driver.showSaid()
  script.said = { outcome: 'succeeded', body: { said: [word(2), word(1)], before: null } }
  await driver.showEarlier()
  await driver.showEarlier()
  expect(named('list-said').map(([, { before }]) => before)).toEqual([null, 3])
  script.said = { outcome: 'succeeded', body: { said: [word(5), word(4)], before: 4 } }
  streams[0]!.push()
  await turns()
  const { said } = driver.getState()
  expect(said?.said.map(({ id }) => id)).toEqual(['W5', 'W4', 'W3', 'W2', 'W1'])
  expect(said).toMatchObject({ before: null, isReading: false, failed: false })
  script.said = { outcome: 'basis-unavailable' }
  streams[0]!.push()
  await turns()
  expect(driver.getState().said).toMatchObject({ failed: true, said: said?.said })
})

it('the choice for the next session is of one tenant, and is taken once', () => {
  const next = new NextSession()
  let told = 0
  next.subscribe(() => (told += 1))
  next.set('one', true)
  expect([next.isOn('one'), next.isOn('two'), next.take('two')]).toEqual([true, false, false])
  expect([next.take('one'), next.isOn('one'), next.take('one')]).toEqual([true, false, false])
  expect(told).toBe(2)
})
