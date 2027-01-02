import { readFileSync } from 'node:fs'
import { PROVIDER_CASES, type PlatformWorld } from '@omne-harness/im-contract/testing'
import { guestProvider } from '@omne-harness/im-cordis-contract'
import { describe, expect, it } from 'vitest'
import { HOUSE_TOKEN, startHouse } from '../../im-contract/tests/stand-in/house.ts'

const EXAMPLE = new URL('../skills/connect-im/example/', import.meta.url)
const HOST = 'chat.example.com'
type Asked = Readonly<{
  method: string
  host: string
  path: string
  headers?: Record<string, string>
  body?: string
  credential?: string
}>

/** The port `outbound` as the host lends it, as far as the example goes: one request, never again, the secret put in on the way. */
const outbound = (base: string, token: string | null) => ({
  async request({ method, host, path, headers, body, credential }: Asked) {
    if (host !== HOST) return { outcome: 'refused', reason: `host-not-declared: ${host}` }
    if (token === null)
      return { outcome: 'refused', reason: `credential-missing: ${String(credential)}` }
    try {
      const reply = await fetch(`${base}${path}`, {
        method,
        headers: { ...headers, authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body }),
      })
      const value = {
        status: reply.status,
        headers: Object.fromEntries(reply.headers),
        body: await reply.text(),
      }
      return { outcome: 'done', value }
    } catch (error) {
      return { outcome: 'refused', reason: `network: ${String(error)}` }
    }
  },
})

async function exampleOver(base: string, token: string | null = HOUSE_TOKEN) {
  const { house } = (await import(new URL('house.js', EXAMPLE).href)) as { house(): object }
  const ports = { outbound: outbound(base, token) }
  const given = Object.fromEntries(
    Object.entries(house()).map(([name, part]) => [
      name,
      typeof part === 'function' ? (input: object) => part({ ...input, ports }) : part,
    ]),
  )
  return guestProvider(given, 'the IM')
}
const ACCESS = { account: 'house', options: {}, keys: {}, signal: new AbortController().signal }

async function world(): Promise<PlatformWorld> {
  const house = await startHouse()
  const provider = await exampleOver(house.url)
  let askedAt = 0
  return {
    provider: {
      ...provider,
      pull(from) {
        askedAt = Date.now()
        return provider.pull!(from)
      },
    },
    access: ACCESS,
    group: { id: house.room, name: '华东退货项目组', kind: 'group' },
    speak: async text => void house.say('u-li', house.room, `@小助理 ${text}`),
    repeats: async () => house.repeats(),
    goesAway() {
      house.faults.offline = true
      return () => void (house.faults.offline = false)
    },
    meets(what) {
      house.faults.refuse = what === 'refused' ? 'the bot may not write here' : null
      if (what === 'answer-lost') house.faults.loseAnswers = 1
      if (what === 'too-soon') house.faults.tooSoon = 1
    },
    sent: async () => house.messages.filter(({ from }) => from === 'u-bot').map(({ text }) => text),
    links: () => Number(Date.now() - askedAt < 300),
    close: house.close,
  }
}

describe('the example a company copies keeps what every platform keeps', () => {
  it.concurrent.each(PROVIDER_CASES)('$name', { timeout: 40_000 }, async ({ run }) => {
    const house = await world()
    try {
      await run(house)
    } finally {
      await house.close()
    }
  })
})

describe('the example', () => {
  it('tells which of what it needs is not there', async () => {
    const house = await startHouse()
    try {
      const faultOf = async (token: string | null) => {
        const checked = await (await exampleOver(house.url, token)).check(ACCESS)
        return checked.kind === 'fault' ? checked.faults[0]?.kind : checked.kind
      }
      expect([await faultOf(HOUSE_TOKEN), await faultOf(null), await faultOf('wrong')]).toEqual([
        'ready',
        'key-missing',
        'key-refused',
      ])
      house.faults.offline = true
      expect(await faultOf(HOUSE_TOKEN)).toBe('unreachable')
    } finally {
      await house.close()
    }
  })

  it('hears who is from outside, what is taken back, and whom a private word is from', async () => {
    const house = await startHouse()
    try {
      const provider = await exampleOver(house.url)
      const { cursor } = await provider.pull!({ ...ACCESS, cursor: null })
      const said = house.say('u-out', house.room, '报价多少')
      house.recalls(said.id)
      house.say('u-li', house.directWith('u-li'), '在吗')
      const { heard } = await provider.pull!({ ...ACCESS, cursor })
      expect(
        heard.map(({ kind, of, place, from, addressed }) => [
          kind,
          of,
          place.kind,
          from.kind,
          addressed,
        ]),
      ).toEqual([
        ['said', null, 'group', 'outsider', 'no'],
        ['withdrawn', said.id, 'group', 'outsider', 'no'],
        ['said', null, 'private', 'colleague', 'yes'],
      ])
      expect(heard[2]?.place.name).toBe('小李')
    } finally {
      await house.close()
    }
  })

  it('finds people by name and by id, and reads a talk back a page at a time', async () => {
    const house = await startHouse()
    try {
      const provider = await exampleOver(house.url)
      const found = await provider.people({ ...ACCESS, find: { name: '小李' } })
      expect(found).toMatchObject({ people: [{ id: 'u-li', title: '仓库', outside: false }] })
      const members = await provider.people({ ...ACCESS, find: { group: house.room } })
      expect(members.kind === 'read' && members.people.length).toBe(3)
      for (let no = 1; no <= 40; no += 1) house.say('u-li', house.room, `第 ${String(no)} 句`)
      const place = { id: house.room, name: 'g', kind: 'group' } as const
      const read = (before: string | null) =>
        provider.history!({ ...ACCESS, place, topic: null, before, limit: 30 })
      const last = await read(null)
      if (last.kind !== 'read') throw new Error(last.reason)
      expect([last.messages.length, last.messages.at(-1)?.text]).toEqual([30, '第 40 句'])
      expect(await read(last.more)).toMatchObject({ messages: { length: 10 }, more: null })
    } finally {
      await house.close()
    }
  })

  it('is written for a made-up chat, and its package says where it goes', () => {
    const manifest = JSON.parse(readFileSync(new URL('plugin.json', EXAMPLE), 'utf8')) as {
      server: { outbound: { hosts: string[] }; members: { point: string; module: string }[] }
    }
    expect(manifest.server.outbound.hosts).toEqual([HOST])
    expect(manifest.server.members).toMatchObject([{ point: 'im.providers', module: 'house.js' }])
  })
})
