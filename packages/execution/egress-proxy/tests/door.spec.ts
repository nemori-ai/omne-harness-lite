import net from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { destinationOf } from '@omne-harness/execution-environment-contract'
import { reachOf } from '../src/address.ts'
import { OPEN, openDoor, openOutside, said, shut, sleep, socks, tunnel } from './stand.ts'

let outside: Awaited<ReturnType<typeof openOutside>>
beforeAll(async () => {
  outside = await openOutside()
})
afterAll(() => outside.close())
const until = (holds: () => boolean) => expect.poll(holds, { timeout: 3_000 }).toBe(true)

describe('lets a client through', () => {
  it('by CONNECT, and answers in the version it asked in', async () => {
    const door = await openDoor()
    const one = await tunnel(door.port, `a.test:${outside.echo}`)
    expect(one.status).toMatch(/^HTTP\/1\.1 200/u)
    one.client.write('hi')
    await until(() => one.body() === 'hi')
    expect((await tunnel(door.port, `a.test:${outside.echo}`, '1.0')).status).toMatch(
      /^HTTP\/1\.0 200/u,
    )
    await door.close()
  })

  it('by a plain proxy request, and keeps what was meant for the proxy', async () => {
    const door = await openDoor()
    const text = await said(
      door.port,
      `POST http://web.test:${outside.web}/x?y=1 HTTP/1.1\r\nHost: other.test\r\nProxy-Authorization: Basic c2VjcmV0\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello`,
    )
    expect(text).toContain(`web POST web.test:${outside.web} /x?y=1 body=5 signed=no`)
    await door.close()
  })

  it('by SOCKS5, with what it sent ahead', async () => {
    const door = await openDoor()
    const { code, body, client } = await socks(door.port, 'a.test', outside.echo, 'yo')
    expect(code).toBe(0)
    await until(() => body() === 'yo')
    client.destroy()
    await door.close()
  })

  it('who has said everything and still hears the answer', async () => {
    const door = await openDoor()
    const { client, body } = await tunnel(door.port, `half.test:${outside.echo}`)
    client.end('last')
    await until(() => body() === 'lastBYE')
    await door.close()
  })
})

describe('asks', () => {
  it('once for one destination, however many connections and spellings there are', async () => {
    const door = await openDoor({ answer: () => sleep(100, OPEN) })
    const many = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        tunnel(door.port, `${['Same.TEST', 'same.test.', 'same.test'][index % 3]}:${outside.echo}`),
      ),
    )
    expect(many.every(({ isOpen }) => isOpen)).toBe(true)
    expect(door.asked).toEqual([`same.test:${outside.echo}`])
    await door.close()
  })

  it('for each destination on one kept connection, and counts the bytes of each apart', async () => {
    const door = await openDoor()
    const long = 'z'.repeat(5_000)
    await said(
      door.port,
      `POST http://one.test:${outside.web}/ HTTP/1.1\r\nHost: one.test\r\nContent-Length: 5000\r\n\r\n${long}GET http://two.test:${outside.web}/ HTTP/1.1\r\nHost: two.test\r\nConnection: close\r\n\r\n`,
    )
    expect(door.asked).toEqual([`one.test:${outside.web}`, `two.test:${outside.web}`])
    await until(() => door.kinds().filter(kind => kind === 'closed').length === 2)
    const [one, two] = door.door.report().reached
    expect(one!.sentBytes).toBeGreaterThan(5_000)
    expect(two!.sentBytes).toBeLessThan(1_000)
    await door.close()
  })

  it('nobody of what was brought', async () => {
    const to = destinationOf(`given.test:${outside.echo}`)!.key
    const door = await openDoor({ opened: [[to, OPEN]], answer: () => shut('no') })
    expect((await tunnel(door.port, to)).isOpen).toBe(true)
    expect(door.asked).toEqual([])
    await door.close()
  })

  it('before it looks up the name: one that is refused is never looked up', async () => {
    const door = await openDoor({ answer: () => shut('no') })
    await tunnel(door.port, `told-by-its-name.evil.test:${outside.echo}`)
    expect(door.resolved).toEqual([])
    await door.close()
  })
})

describe('refuses', () => {
  it('with the reason in the status line, the next step in the body, and both in the report', async () => {
    const door = await openDoor({ answer: () => shut('WHY-42', '去设置里放行') })
    const to = `no.test:${outside.echo}`
    const { status, body } = await tunnel(door.port, to)
    expect(status).toBe(`HTTP/1.1 403 sandbox: ${to} blocked: WHY-42`)
    await until(() => Buffer.from(body(), 'latin1').toString().includes('去设置里放行'))
    const plain = await said(
      door.port,
      `GET http://${to}/ HTTP/1.1\r\nHost: no.test\r\nConnection: close\r\n\r\n`,
    )
    expect(plain).toMatch(/^HTTP\/1\.1 403 [^\r]*WHY-42/u)
    expect(plain).toContain('去设置里放行')
    expect((await socks(door.port, 'no.test', outside.echo)).code).toBe(2)
    expect(door.door.report().refused).toEqual([
      { to, times: 3, why: 'WHY-42', next: '去设置里放行' },
    ])
    await door.close()
    expect(door.kinds()).toEqual(['refused', 'refused-again'])
    expect(door.records.at(-1)).toMatchObject({ to, times: 2 })
  })

  it('when nobody could tell, and asks the next one again', async () => {
    const door = await openDoor({ answer: () => ({ kind: 'unavailable' }) })
    const to = `broken.test:${outside.echo}`
    expect((await tunnel(door.port, to)).status).toContain('403')
    door.says(() => OPEN)
    expect((await tunnel(door.port, to)).isOpen).toBe(true)
    await door.close()
  })

  it('one that waited too long, while the question stays', async () => {
    let answer: (value: typeof OPEN) => void = () => undefined
    const door = await openDoor({
      limits: { holdMs: 200 },
      answer: () => new Promise(settle => (answer = settle)),
    })
    const to = `slow.test:${outside.echo}`
    const began = performance.now()
    expect((await tunnel(door.port, to)).status).toContain('still being decided')
    expect(performance.now() - began).toBeGreaterThan(150)
    const second = tunnel(door.port, to)
    await until(() => door.door.report().refused.length === 0)
    answer(OPEN)
    expect((await second).isOpen).toBe(true)
    expect(door.asked).toHaveLength(1)
    await door.close()
  })

  it.each([
    ['this link, whoever let it through', 'meta.test', OPEN, 'leads to this machine'],
    [
      'a private network, for one let through for public addresses',
      'lan.test',
      { ...OPEN, only: 'public' as const },
      'private network',
    ],
    [
      'a private address written out, for the same',
      '192.168.1.1',
      { ...OPEN, only: 'public' as const },
      'private network',
    ],
  ])('a name that leads to %s', async (_what, host, by, why) => {
    const door = await openDoor({ answer: () => by })
    const { status } = await tunnel(door.port, `${host}:80`)
    expect(status).toContain('403')
    expect(status).toContain(why)
    expect(door.kinds()).toEqual(['refused'])
    await door.close()
  })

  it.each(['localhost', '127.1', '0x7f.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]', '0'])(
    'a port of this machine written %s, and asks nobody',
    async host => {
      const door = await openDoor()
      expect((await tunnel(door.port, `${host}:${outside.echo}`)).status).toContain(
        `localhost:${outside.echo} blocked`,
      )
      expect(door.asked).toEqual([])
      await door.close()
    },
  )

  it('what is not one destination', async () => {
    const door = await openDoor()
    const before = outside.seen.connections
    for (const host of [
      'evil.test\x00.good.test',
      'evil.test%00.good.test',
      Buffer.from('evil。test').toString('latin1'),
      'a b.test',
      'evil.test\x01',
      'good.test@evil.test',
    ])
      expect((await tunnel(door.port, `${host}:${outside.echo}`)).isOpen, host).toBe(false)
    expect((await socks(door.port, 'evil.test\x00.good.test', outside.echo)).code).not.toBe(0)
    expect(await said(door.port, 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n')).toMatch(/ 400 /u)
    expect(door.asked).toEqual([])
    expect(outside.seen.connections).toBe(before)
    await door.close()
  })

  it('one too many at once, and says so', async () => {
    const door = await openDoor({ limits: { connections: 2 } })
    const to = `many.test:${outside.echo}`
    const [one] = await Promise.all([tunnel(door.port, to), tunnel(door.port, to)])
    expect((await tunnel(door.port, to)).status).toContain('too many')
    one!.client.destroy()
    await until(() => door.kinds().includes('closed'))
    expect((await tunnel(door.port, to)).isOpen).toBe(true)
    await door.close()
  })
})

describe('writes down', () => {
  it('a connection before a byte of it goes, and what went when it is over', async () => {
    const door = await openDoor()
    const before = outside.seen.bytes
    const { client } = await tunnel(door.port, `count.test:${outside.echo}`)
    expect(door.kinds()).toEqual(['opening'])
    client.write('x'.repeat(50_000))
    await until(() => outside.seen.bytes - before === 50_000)
    client.destroy()
    await until(() => door.kinds().includes('closed'))
    expect(door.records.at(-1)).toMatchObject({ kind: 'closed', sentBytes: 50_000 })
    await door.close()
  })

  it('nothing, and then lets nothing go', async () => {
    const door = await openDoor({ world: { write: async () => false } })
    const before = outside.seen.connections
    expect((await tunnel(door.port, `lost.test:${outside.echo}`)).status).toContain(
      'could not be written',
    )
    expect(outside.seen.connections).toBe(before)
    await door.close()
  })

  it('that one let through never connected', async () => {
    const door = await openDoor()
    const free = net.createServer()
    const port = await new Promise<number>(settle =>
      free.listen(0, '127.0.0.1', () => settle((free.address() as net.AddressInfo).port)),
    )
    await new Promise(settle => free.close(settle))
    expect((await tunnel(door.port, `dead.test:${port}`)).status).toContain('502')
    expect(door.kinds()).toEqual(['opening', 'unreached'])
    expect(door.door.report()).toMatchObject({
      reached: [],
      unreached: [{ times: 1, why: 'ECONNREFUSED' }],
    })
    await door.close()
  })

  it('in a report only what is new, of one that goes on too', async () => {
    const door = await openDoor()
    const { client, body } = await tunnel(door.port, `long.test:${outside.echo}`)
    client.write('12345')
    await until(() => body().length === 5)
    expect(door.door.report().reached).toMatchObject([{ times: 1, sentBytes: 5, receivedBytes: 5 }])
    client.write('678')
    await until(() => body().length === 8)
    expect(door.door.report().reached).toMatchObject([{ times: 0, sentBytes: 3, receivedBytes: 3 }])
    await door.close()
  })
})

describe('when somebody leaves', () => {
  it('goes nowhere for a client that hung up while it waited', async () => {
    let answer: (value: typeof OPEN) => void = () => undefined
    const door = await openDoor({ answer: () => new Promise(settle => (answer = settle)) })
    const before = outside.seen.connections
    const client = net.connect(door.port, '127.0.0.1')
    client.write(`CONNECT bye.test:${outside.echo} HTTP/1.1\r\n\r\n`)
    await until(() => door.asked.length === 1)
    client.destroy()
    await sleep(50)
    answer(OPEN)
    await sleep(100)
    expect(outside.seen.connections).toBe(before)
    expect(door.records).toEqual([])
    await door.close()
  })

  it('keeps to what was open once the call is over, and forgets it for the next', async () => {
    const door = await openDoor()
    const [old, fresh] = [`old.test:${outside.echo}`, `new.test:${outside.echo}`]
    await tunnel(door.port, old)
    door.door.heldBy(null)
    expect((await tunnel(door.port, old)).isOpen).toBe(true)
    expect((await tunnel(door.port, fresh)).status).toContain('the call that started this is over')
    expect(door.asked).toEqual([old])
    door.door.heldBy('two')
    expect((await tunnel(door.port, old)).isOpen).toBe(true)
    expect(door.asked).toEqual([old, old])
    await door.close()
  })

  it('cuts everything off with the sandbox, and serves its port no more', async () => {
    const door = await openDoor()
    const { client } = await tunnel(door.port, `end.test:${outside.echo}`)
    const cut = new Promise(settle => client.once('end', settle))
    await door.close()
    await cut
    expect((await tunnel(door.port, `end.test:${outside.echo}`)).isOpen).toBe(false)
  })
})

it.each([
  ['127.0.0.1', 'here'],
  ['169.254.169.254', 'here'],
  ['fe80::1', 'here'],
  ['::1', 'here'],
  ['::ffff:127.0.0.1', 'here'],
  ['64:ff9b::7f00:1', 'here'],
  ['10.1.2.3', 'private'],
  ['172.31.0.1', 'private'],
  ['172.32.0.1', 'public'],
  ['fd00::1', 'private'],
  ['64:ff9b::a01:203', 'private'],
  ['64:ff9b::808:808', 'public'],
  ['198.18.0.7', 'public'],
  ['1.1.1.1', 'public'],
  ['2606:4700::1111', 'public'],
])('takes the address %s for %s', (address, reach) => {
  expect(reachOf(address)).toBe(reach)
})
