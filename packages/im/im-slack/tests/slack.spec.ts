import type { Heard, SendInput } from '@omne-harness/im-contract'
import { afterEach, describe, expect, it } from 'vitest'
import { LinkFault, manifestLink, slackManifest } from '../src/index.ts'
import { connected, ledger, until } from './account.ts'
import { BOT, KEYS } from './stand-in/slack.ts'

const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close()
})
async function world(options: Parameters<typeof connected>[0] = {}) {
  const made = await connected(options)
  open.push(made.slack.close)
  return made
}
async function linked(options: Parameters<typeof connected>[0] = {}) {
  const made = await world(options)
  const book = ledger()
  const link = await made.provider.connect({ ...made.access(), ...book.on, cursor: null })
  open.push(link.close)
  return { ...made, book, link, room: made.slack.room(options.channels?.[0]?.name ?? 'huadong') }
}
const last = (said: readonly Heard[]): Heard => {
  const found = said.at(-1)
  if (found === undefined) throw new Error('nothing was heard')
  return found
}

describe('what is heard', () => {
  it('is told by who said it, where, in which thread, and whether the assistant was named', async () => {
    const { slack, book, room } = await linked()
    const ts = await slack.say(
      'xiaoli',
      room,
      `<@${BOT.user}> 上周的口径改了吗 &amp; <https://a.example/x|这份>`,
    )
    await until(() => book.said().length === 1)
    expect(last(book.said())).toMatchObject({
      id: `${room}:${ts}`,
      kind: 'said',
      place: { id: room, name: 'huadong', kind: 'group' },
      topic: null,
      from: { id: slack.user('xiaoli'), name: '小李', kind: 'colleague' },
      addressed: 'yes',
      text: expect.stringMatching(
        /^@\S+ 上周的口径改了吗 & 这份 \(https:\/\/a\.example\/x\)$/u,
      ) as string,
    })
    await slack.say('chenchen', room, '我也想知道', { thread: ts })
    await until(() => book.said().length === 2)
    expect(last(book.said())).toMatchObject({ topic: ts, addressed: 'no', from: { name: '陈晨' } })
    const dm = await slack.open('xiaoli')
    await slack.say('xiaoli', dm, '私下问一句')
    await until(() => book.said().length === 3)
    expect(last(book.said())).toMatchObject({ topic: null, place: { id: dm, kind: 'private' } })
  })

  it('says of an edit and a withdrawal which message it is of', async () => {
    const { slack, book, room } = await linked()
    const ts = await slack.say('xiaoli', room, '原话')
    await until(() => book.said().length === 1)
    await slack.edit('xiaoli', room, ts, '改过的话')
    await until(() => book.said().length === 2)
    expect(last(book.said())).toMatchObject({
      kind: 'edited',
      of: `${room}:${ts}`,
      text: '改过的话',
    })
    await slack.erase('xiaoli', room, ts)
    await until(() => book.said().length === 3)
    expect(last(book.said())).toMatchObject({ kind: 'withdrawn', of: `${room}:${ts}`, text: '' })
  })

  it('takes a guest, one of another workspace and everybody in a shared channel for somebody outside', async () => {
    const people = [
      { name: 'xiaoli', real: '小李' },
      { name: 'guest', real: '顾问', kind: 'guest' },
      { name: 'other', real: '外司', kind: 'elsewhere' },
    ] as const
    const { slack, book, room } = await linked({
      people,
      channels: [{ name: 'huadong' }, { name: 'both', shared: true }],
    })
    for (const [who, where] of [
      ['xiaoli', room],
      ['guest', room],
      ['other', room],
      ['xiaoli', slack.room('both')],
    ] as const) {
      const before = book.said().length
      await slack.say(who, where, '一句')
      await until(() => book.said().length === before + 1)
    }
    expect(book.said().map(({ from }) => from.kind)).toEqual([
      'colleague',
      'outsider',
      'outsider',
      'outsider',
    ])
  })

  it('hears its own words as those of a bot, and that it was taken out of a channel', async () => {
    const { slack, provider, access, book, room } = await linked()
    await provider.send(sending(access(), room))
    await until(() => book.heard.length === 1)
    expect(last(book.heard).from).toMatchObject({ id: BOT.user, kind: 'bot' })
    slack.leaves(room)
    await until(() => book.moves.length === 1)
    expect(book.moves).toEqual([`${room} out`])
  })
})

const sending = (
  access: ReturnType<Awaited<ReturnType<typeof connected>>['access']>,
  room: string,
  more: Partial<SendInput> = {},
): SendInput => ({
  ...access,
  id: 'n-1',
  text: '没改 <@U_X> & <!channel>',
  to: { place: { id: room, name: 'huadong', kind: 'group' }, person: null, topic: null },
  ...more,
})

describe('what is sent', () => {
  it('opens a thread in a channel, goes on in it, and finds the private talk of a person', async () => {
    const { slack, provider, access } = await world()
    const room = slack.room('huadong')
    const first = await provider.send(sending(access(), room))
    if (first.kind !== 'sent') throw new Error(first.kind)
    expect(first.id).toBe(`${room}:${first.topic ?? ''}`)
    const to = {
      place: { id: room, name: '', kind: 'group' },
      person: null,
      topic: first.topic,
    } as const
    expect(await provider.send(sending(access(), room, { id: 'n-2', to }))).toMatchObject({
      topic: first.topic,
    })
    const person = slack.user('xiaoli')
    const alone = await provider.send(
      sending(access(), room, { id: 'n-3', to: { place: null, person, topic: null } }),
    )
    expect(alone).toMatchObject({ kind: 'sent', topic: null, place: await slack.open('xiaoli') })
  })

  it('names nobody and calls no room by what stands in the words, and carries a number and nothing else', async () => {
    const { slack, provider, access } = await world()
    await provider.send(sending(access(), slack.room('huadong')))
    expect(slack.posted).toHaveLength(1)
    const { text, metadata } = slack.posted[0] ?? {}
    expect(text).toBe('没改 &lt;@U_X&gt; &amp; &lt;!channel&gt;')
    expect(JSON.parse(String(metadata))).toEqual({
      event_type: 'omne_im',
      event_payload: { id: 'n-1' },
    })
  })

  it('is found by its words where numbers do not come back', async () => {
    const { slack, provider, access } = await world()
    const input = sending(access(), slack.room('huadong'))
    const since = new Date().toISOString()
    slack.faults.hidesIds = true
    await provider.send(input)
    expect(await provider.find({ ...input, since, byText: false })).toEqual({ kind: 'not-there' })
    expect(await provider.find({ ...input, since, byText: true })).toMatchObject({ kind: 'found' })
    const other = { ...input, text: '另一句', since, byText: true }
    expect(await provider.find(other)).toEqual({ kind: 'not-there' })
  })

  it('did not go when nobody could be reached at all', async () => {
    const { slack, provider, access } = await world()
    const input = sending(access(), slack.room('huadong'))
    await slack.close()
    open.length = 0
    expect(await provider.send(input)).toEqual({
      kind: 'refused',
      reason: 'unreachable',
      gone: false,
    })
  })
})

describe('an account', () => {
  it('is ready with both keys and every permission', async () => {
    const { provider, access } = await world()
    expect(await provider.check(access())).toMatchObject({
      kind: 'ready',
      self: { id: BOT.user, bot: BOT.bot },
    })
  })

  it('says which key is missing or refused, and which permission is not there', async () => {
    const { slack, provider, access } = await world()
    const faults = async (more = {}) => {
      const checked = await provider.check(access(more))
      return checked.kind === 'fault'
        ? checked.faults.map(({ kind, what }) => `${kind} ${what ?? ''}`)
        : []
    }
    expect(await faults({ keys: {} })).toEqual(['key-missing appToken', 'key-missing botToken'])
    expect(await faults({ keys: { ...KEYS, appToken: 'xapp-wrong' } })).toEqual([
      'key-refused appToken',
    ])
    expect(await faults({ keys: { ...KEYS, botToken: 'xoxb-wrong' } })).toEqual([
      'key-refused botToken',
    ])
    // The two keys in each other's place.
    const swapped = { appToken: KEYS['botToken'], botToken: KEYS['appToken'] }
    expect(await faults({ keys: swapped })).toEqual([
      'key-refused botToken',
      'key-refused appToken',
    ])
    slack.faults.withoutScopes.add('im:history').add('connections:write')
    expect(await faults()).toEqual([
      'permission-missing im:history',
      'permission-missing connections:write',
    ])
  })

  it('cannot be linked with a key that is refused, and leaves nothing open', async () => {
    const { slack, provider, access } = await world()
    slack.faults.badKeys.add('appToken')
    const { on } = ledger()
    const linking = provider.connect({ ...access(), ...on, cursor: null })
    await expect(linking).rejects.toEqual(new LinkFault({ kind: 'key-refused', what: 'appToken' }))
    expect(slack.links()).toBe(0)
  })

  it('takes a new connection when Slack asks for one, and loses nothing', async () => {
    const { slack, book, room } = await linked()
    slack.refresh()
    await slack.say('xiaoli', room, '换线的时候说的')
    await until(() => book.states.filter(state => state === 'linked').length >= 2)
    await until(() => book.said().length === 1)
    await slack.say('xiaoli', room, '换完说的')
    await until(() => book.said().length === 2)
  })

  it('says that a key was taken back while it was away, instead of falling over it', async () => {
    const { slack, book } = await linked()
    slack.faults.badKeys.add('appToken')
    slack.drop()
    await until(() => book.faults.length > 0)
    expect(book.faults[0]).toEqual({ kind: 'key-refused', what: 'appToken' })
  })

  it('asks for the threads that go on when it comes back', async () => {
    const { slack, book, provider, access, room } = await linked()
    const parent = await slack.say('xiaoli', room, `<@${BOT.user}> 问一句`)
    await until(() => book.said().length === 1)
    const { cursor } = book
    await open.pop()?.()
    await slack.say('xiaoli', room, '话题里接着说的', { thread: parent })
    const second = ledger()
    second.goingOn.push({ place: room, topic: parent, sent: [] })
    const link = await provider.connect({ ...access(), ...second.on, cursor })
    open.push(link.close)
    await until(() => second.said().some(({ text }) => text === '话题里接着说的'))
  })

  it('misses nothing where one thread is gone, or something cannot be written down at first', async () => {
    const { slack, book, provider, access, room } = await linked({
      channels: [{ name: 'huadong' }, { name: 'second' }],
    })
    const parent = await slack.say('xiaoli', room, `<@${BOT.user}> 问一句`)
    await until(() => book.said().length === 1)
    const { cursor } = book
    await open.pop()?.()
    await slack.say('xiaoli', room, '话题里接着说的', { thread: parent })
    await slack.say('chenchen', slack.room('second'), '另一个群里说的')
    const second = ledger()
    second.fails = 1
    second.goingOn.push(
      { place: room, topic: '1.000100', sent: [] },
      { place: 'C_GONE', topic: parent, sent: [] },
      { place: room, topic: parent, sent: [] },
    )
    const link = await provider.connect({ ...access(), ...second.on, cursor })
    open.push(link.close)
    await until(() => second.said().length >= 3)
    expect(new Set(second.said().map(({ text }) => text))).toEqual(
      new Set([
        expect.stringContaining('问一句'),
        '话题里接着说的',
        '另一个群里说的',
      ]) as Set<string>,
    )
  })

  it('does not remember to have come further than what is not written down, and fetches it itself', async () => {
    const { slack, provider, access } = await world({ retriesMs: [] })
    const room = slack.room('huadong')
    const book = ledger()
    const cursors: (string | null)[] = []
    let isAway = true
    const taken = async (heard: Heard, cursor: string | null) => {
      if (isAway && heard.text === '写不下的') throw new Error('the storage is away')
      await book.on.taken(heard, cursor)
      cursors.push(cursor)
    }
    const link = await provider.connect({ ...access(), ...book.on, taken, cursor: null })
    open.push(link.close)
    const start = link.cursor()
    await slack.say('xiaoli', room, '写不下的')
    await slack.say('xiaoli', room, '后说的')
    await until(() => book.said().length === 1)
    expect([cursors.at(-1), link.cursor()]).toEqual([start, start])
    isAway = false
    await until(() => book.said().length === 2)
  })

  it('is not left connected where whoever asked for it is gone before it is there', async () => {
    const { slack, provider, access } = await world()
    const stop = new AbortController()
    const { on } = ledger()
    const linking = provider.connect({ ...access({ signal: stop.signal }), ...on, cursor: null })
    stop.abort()
    await expect(linking).rejects.toBeInstanceOf(LinkFault)
    await until(() => slack.links() === 0)
  })

  it('closes with the signal it was given, and keeps no timer running', async () => {
    const { slack, provider, access } = await world()
    const before = process.getActiveResourcesInfo().filter(kind => kind === 'Timeout').length
    const stop = new AbortController()
    const { on } = ledger()
    const link = await provider.connect({ ...access({ signal: stop.signal }), ...on, cursor: null })
    expect(slack.links()).toBe(1)
    stop.abort()
    await link.close()
    await until(() => slack.links() === 0)
    await until(
      () =>
        process.getActiveResourcesInfo().filter(kind => kind === 'Timeout').length <= before + 1,
    )
  })
})

describe('finding people', () => {
  it('lists everybody of a name, whole names first, and the groups', async () => {
    const people = [
      { name: 'chen1', real: '陈晨' },
      { name: 'chen2', real: '陈晨光' },
      { name: 'chen3', real: '陈晨' },
      { name: 'li', real: '小李' },
    ]
    const { slack, provider, access } = await world({ people, channels: [{ name: 'chenlun' }] })
    const found = await provider.people({ ...access(), find: { name: '陈晨' } })
    expect(found).toMatchObject({
      kind: 'read',
      people: [{ name: '陈晨' }, { name: '陈晨' }, { name: '陈晨光' }],
    })
    const groups = await provider.people({ ...access(), find: { name: '#chen' } })
    expect(groups).toMatchObject({
      groups: [{ id: slack.room('chenlun'), name: 'chenlun', outside: false }],
    })
    const inside = await provider.people({ ...access(), find: { group: slack.room('chenlun') } })
    expect(inside.kind === 'read' && inside.people.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['小李', '陈晨', '陈晨光']),
    )
  })

  it('says of a channel shared with another company that others read it', async () => {
    const { slack, provider, access } = await world({ channels: [{ name: 'both', shared: true }] })
    const id = slack.room('both')
    for (const find of [{ id }, { name: 'both' }])
      expect(await provider.people({ ...access(), find })).toMatchObject({
        groups: [{ id, outside: true }],
      })
  })

  it('reads back what was said, oldest first', async () => {
    const { slack, provider, access } = await world()
    const id = slack.room('huadong')
    await slack.say('xiaoli', id, '一')
    await slack.say('xiaoli', id, '二')
    const place = { id, name: 'huadong', kind: 'group' } as const
    const read = await provider.history?.({
      ...access(),
      place,
      topic: null,
      before: null,
      limit: 10,
    })
    expect(read?.kind === 'read' && read.messages.map(({ text }) => text).slice(-2)).toEqual([
      '一',
      '二',
    ])
  })
})

describe('the application', () => {
  it('is made by one link with what it needs and no address of this machine', () => {
    const link = new URL(manifestLink('王宁的助理'))
    expect(`${link.origin}${link.pathname}`).toBe('https://api.slack.com/apps')
    expect(link.searchParams.get('new_app')).toBe('1')
    const manifest = JSON.parse(link.searchParams.get('manifest_json') ?? '') as unknown
    expect(manifest).toEqual(JSON.parse(JSON.stringify(slackManifest('王宁的助理'))))
    expect(manifest).toMatchObject({
      settings: { socket_mode_enabled: true, interactivity: { is_enabled: true } },
    })
    expect(JSON.stringify(manifest)).not.toContain('request_url')
  })
})
