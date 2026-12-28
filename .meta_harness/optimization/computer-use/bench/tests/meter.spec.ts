import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startMeter, type Meter, type MeterOptions } from '../rig/meter.ts'

const ends: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const end of ends.splice(0)) await end()
})

type Heard = { path: string; authorization: string | undefined; body: string }
async function world(
  more: Partial<MeterOptions> = {},
  answer = 'data: {"usage":{"cost":0.25}}\n\n',
  status = 200,
) {
  const heard: Heard[] = []
  const provider = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += String(chunk)))
    request.on('end', () => {
      heard.push({ path: request.url!, authorization: request.headers.authorization, body })
      response.writeHead(status, { 'content-type': 'text/event-stream' })
      response.end(answer)
    })
  })
  await new Promise<void>(done => provider.listen(0, '127.0.0.1', done))
  const ledger = join(mkdtempSync(join(tmpdir(), 'meter-')), 'ledger.jsonl')
  const origin = `http://127.0.0.1:${String((provider.address() as AddressInfo).port)}`
  const options = {
    key: 'the-key',
    limit: 1,
    most: 0.5,
    ledger,
    host: '127.0.0.1',
    origin,
    ...more,
  }
  const meter = await startMeter(options)
  ends.push(
    () => meter.ends(),
    () => new Promise(done => provider.close(() => done())),
  )
  const lines = () =>
    readFileSync(ledger, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line) as object)
  return { meter, heard, lines, options }
}
const ask = (meter: Meter, token: string, path = '/api/v1/chat/completions') =>
  fetch(`${meter.url}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: '{"model":"m"}',
  })

describe('the way of every model request of a run', () => {
  it('passes a request on under the key of the bench, asks what it cost, and writes that down', async () => {
    const { meter, heard, lines } = await world()
    const answer = await ask(meter, meter.opens('one'))
    expect(await answer.text()).toContain('0.25')
    expect(heard).toEqual([
      {
        path: '/api/v1/chat/completions',
        authorization: 'Bearer the-key',
        body: '{"model":"m","usage":{"include":true}}',
      },
    ])
    expect(lines()).toMatchObject([{ run: 'one', cost: 0.25, counted: 0.25, status: 200 }])
    expect(JSON.stringify(lines())).not.toContain('the-key')
  })

  it('takes the address with and without what an application puts before it', async () => {
    const { meter, heard } = await world()
    await (await ask(meter, meter.opens('one'), '/v1/chat/completions')).text()
    expect(heard[0]!.path).toBe('/api/v1/chat/completions')
  })

  it('refuses at the limit, and goes on from what was spent before', async () => {
    const { meter, heard, options } = await world()
    const token = meter.opens('one')
    const statuses = []
    for (let nth = 0; nth < 4; nth += 1) {
      const answer = await ask(meter, token)
      await answer.text()
      statuses.push(answer.status)
    }
    // A half is set aside for each: the fourth would not fit beside three quarters.
    expect(statuses).toEqual([200, 200, 200, 402])
    expect(heard).toHaveLength(3)
    const again = await startMeter(options)
    ends.push(() => again.ends())
    expect(again.spent()).toBeCloseTo(0.75)
    expect((await ask(again, again.opens('two'))).status).toBe(402)
  })

  it('knows no key but those of runs under way, and nothing else to go to', async () => {
    const { meter, heard } = await world()
    const token = meter.opens('one')
    expect((await ask(meter, token, '/api/v1/../../etc')).status).toBe(404)
    meter.closes('one')
    expect((await ask(meter, token)).status).toBe(401)
    expect((await ask(meter, 'the-key')).status).toBe(401)
    expect(heard).toEqual([])
  })

  it('asks nobody where it holds no key', async () => {
    const { key: _key, ...none } = (await world()).options
    const meter = await startMeter(none)
    ends.push(() => meter.ends())
    expect((await ask(meter, meter.opens('one'))).status).toBe(403)
  })

  it('counts what was refused as nothing, and what told no cost as the most', async () => {
    const refused = await world({}, '{"error":{}}', 429)
    await (await ask(refused.meter, refused.meter.opens('one'))).text()
    expect(refused.meter.spent()).toBe(0)
    const silent = await world({}, 'data: {"choices":[]}\n\n')
    await (await ask(silent.meter, silent.meter.opens('one'))).text()
    expect(silent.meter.spent()).toBe(0.5)
    expect(silent.lines()).toMatchObject([{ cost: null, counted: 0.5 }])
  })
})
