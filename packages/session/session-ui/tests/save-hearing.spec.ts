import { describe, expect, it, vi } from 'vitest'
import type { ArchivedStanding } from '../src/model/archive.ts'
import { EMPTY_CONTENT, mergeHistory, type WireEntry } from '../src/model/content.ts'
import { saveHearingOf } from '../src/model/save-hearing.ts'
import type { SessionResource, SessionResources } from '../src/model/session-resources.ts'
import type { SessionWorkspaces } from '../src/model/session-workspaces.ts'
import { change, file, taken, told } from './fixtures/told-entries.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SAVED = { workspace: 'wsp_1', instance: 'wsi_1', path: 'src/a.ts' }
const NEXT_STEP = 'agent 下一步会知道'
const NEXT_ROUND = 'agent 下一轮会知道'

const attachedTo = (...places: readonly object[]) =>
  ({
    kind: 'attached',
    through: null,
    places: places.map(place => ({
      workspace: 'wsp_1',
      instance: 'wsi_1',
      subdirectory: null,
      standing: { kind: 'usable', directory: '/w' },
      ...place,
    })),
  }) as unknown as SessionResource

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function page(isTouched = true) {
  const listeners = {
    driver: new Set<() => void>(),
    resources: new Set<() => void>(),
    archived: new Set<() => void>(),
  }
  const listening = () => Object.values(listeners).reduce((sum, each) => sum + each.size, 0)
  const state = {
    entries: [] as readonly WireEntry[],
    run: { kind: 'running' } as object,
    resource: attachedTo({}),
    isArchived: false,
    session: 'ses_a',
  }
  const listen = (to: keyof typeof listeners, listener: () => void) => {
    listeners[to].add(listener)
    return () => void listeners[to].delete(listener)
  }
  let content = EMPTY_CONTENT
  const touchedFile = vi.fn(async () => isTouched)
  const release = vi.fn()
  const driver = {
    getState: () => ({
      session: { kind: 'open', session: state.session, run: state.run, content },
    }),
    subscribe: (listener: () => void) => listen('driver', listener),
    touchedFile,
  }
  const resources = {
    read: () => state.resource,
    subscribe: (_tenant: string, _session: string, listener: () => void) =>
      listen('resources', listener),
  }
  const archived = {
    read: () => state.isArchived,
    subscribe: (_tenant: string, listener: () => void) => listen('archived', listener),
  }
  const workspaces = { acquire: () => ({ driver, release }), peek: () => driver }
  const hearing = saveHearingOf(workspaces as unknown as SessionWorkspaces, {
    resources: resources as unknown as SessionResources,
    archived: archived as unknown as ArchivedStanding,
  })
  const become = (next: Partial<typeof state>) => {
    Object.assign(state, next)
    content = mergeHistory(EMPTY_CONTENT, state.entries)
    const to =
      'resource' in next ? 'resources' : 'isArchived' in next ? 'archived' : ('driver' as const)
    for (const listener of Array.from(listeners[to])) listener()
  }
  /** Saves, and follows what is said of it. */
  const saves = async (version = 'v1', isLate = false) => {
    const said: (string | null)[] = []
    const heard = hearing.begin(TENANT, 'ses_a', SAVED, isLate)
    const look = () => heard.saved(version, words => said.push(words))
    const stop = look()
    await settle()
    return { said, stop, look }
  }
  return { become, saves, release, listening, touchedFile }
}

const save = (version: string | null, path = 'src/a.ts') =>
  file(path, null, version === null ? {} : { version })
const heardOf = (at: number, id: string, version: string | null): readonly WireEntry[] => [
  ...told(at, `in_${id}`, [change(id, [save(version)])]),
  taken(at + 2, `in_${id}`),
]

describe('人刚存上的文件旁写它什么时候会知道', () => {
  it('它听到的是这个文件跟着一次合入退回了，不算知道了人刚存的', async () => {
    const { become, saves } = page()
    const { said } = await saves()
    const landing = { landing: 'lnd_1', name: '运费', toward: 'out', is: 'done', count: 1 }
    become({
      entries: [...told(10, 'in_1', [change('l1', [save(null)], { landing })]), taken(12, 'in_1')],
    })
    expect(said).toEqual([NEXT_STEP])
  })

  it('在跑写下一步，歇着写下一轮，取走了撤掉，也不再听', async () => {
    const { become, saves, release, listening } = page()
    const { said } = await saves()
    become({ run: { kind: 'idle' } })
    const put = told(10, 'in_1', [change('c1', [save('v1')])])
    become({ entries: put })
    become({ run: { kind: 'running' } })
    become({ entries: [...put, taken(12, 'in_1')] })
    expect(said).toEqual([NEXT_STEP, NEXT_ROUND, NEXT_STEP, null])
    expect(release).toHaveBeenCalledTimes(1)
    expect(listening()).toBe(0)
  })

  it('它没碰过的文件不写，也不再听；不再看着就不再说', async () => {
    const untouched = page(false)
    expect((await untouched.saves()).said.filter(words => words !== null)).toEqual([])
    expect([untouched.release.mock.calls.length, untouched.listening()]).toEqual([1, 0])
    const left = page()
    const { said, stop } = await left.saves()
    stop()
    left.become({ run: { kind: 'idle' } })
    expect(said).toEqual([NEXT_STEP])
    expect([left.release.mock.calls.length, left.listening()]).toEqual([1, 0])
  })
})

describe('知道的是不是这一次存的那一版', () => {
  it('连存两次：第一次那一版被告知不算第二次的，第二次的才算', async () => {
    const { become, saves } = page()
    const first = await saves('v1')
    first.stop()
    const { said } = await saves('v2')
    become({ entries: heardOf(10, 'c1', 'v1') })
    expect(said).toEqual([NEXT_STEP])
    become({ entries: [...heardOf(10, 'c1', 'v1'), ...heardOf(20, 'c2', 'v2')] })
    expect(said).toEqual([NEXT_STEP, null])
  })

  it('往上翻出来的旧提醒不算，哪怕是同一版或没有写哪一版', async () => {
    const { become, saves } = page()
    const now = [taken(100, 'other')]
    become({ entries: now })
    const { said } = await saves('v1')
    become({ entries: [...heardOf(10, 'c1', 'v1'), ...heardOf(20, 'c2', null), ...now] })
    expect(said).toEqual([NEXT_STEP])
    become({ entries: [...now, ...heardOf(110, 'c3', 'v1')] })
    expect(said).toEqual([NEXT_STEP, null])
  })

  it('没写是哪一版的条目，在存之后才来的算', async () => {
    const { become, saves } = page()
    const { said } = await saves('v1')
    become({ entries: heardOf(10, 'c1', null) })
    expect(said).toEqual([NEXT_STEP, null])
  })

  it('别人存成一样的不算，另一个文件的不算；改名之后按新名字说起的算', async () => {
    const { become, saves } = page()
    const { said } = await saves('v1')
    const agents = { by: { kind: 'agent', session: 's' } }
    const others = [
      ...told(10, 'in_1', [
        change('c1', [save('v1')], agents),
        change('c2', [save(null, 'src/b.ts')]),
        change('c3', [save('v1')], { instance: 'wsi_2' }),
      ]),
      taken(12, 'in_1'),
    ]
    become({ entries: others })
    expect(said).toEqual([NEXT_STEP])
    const renamed = told(20, 'in_2', [change('c4', [save('v1', 'lib/a.ts')])])
    become({ entries: [...others, ...renamed, taken(22, 'in_2')] })
    expect(said).toEqual([NEXT_STEP, null])
  })

  it('没有记录、靠比出来的那一次不知道是谁，内容就是这一版：算', async () => {
    const { become, saves } = page()
    const { said } = await saves('v1')
    const unknown = { by: { kind: 'unknown' } }
    const first = [
      ...told(10, 'in_1', [
        change('c1', [save(null)], unknown),
        change('c2', [save('v0')], unknown),
      ]),
      taken(12, 'in_1'),
    ]
    become({ entries: first })
    expect(said).toEqual([NEXT_STEP])
    const second = [...told(20, 'in_2', [change('c3', [save('v1')], unknown)]), taken(22, 'in_2')]
    become({ entries: [...first, ...second] })
    expect(said).toEqual([NEXT_STEP, null])
  })

  it('事后才问回来的：日志里已经有这一版就不写，没有就写', async () => {
    const { become, saves } = page()
    become({ entries: heardOf(10, 'c1', 'v1') })
    expect((await saves('v1', true)).said).toEqual([null])
    expect((await saves('v2', true)).said).toEqual([NEXT_STEP])
    become({ entries: heardOf(10, 'c1', null) })
    expect((await saves('v2', true)).said).toEqual([null])
  })

  it('收起再打开：还没取走就接着写，期间取走了就不写；碰没碰过只问一次', async () => {
    const { become, saves, touchedFile } = page()
    const { said, stop, look } = await saves()
    stop()
    const again = look()
    await settle()
    expect(said).toEqual([NEXT_STEP, NEXT_STEP])
    again()
    become({ entries: heardOf(10, 'c1', 'v1') })
    look()
    await settle()
    expect(said).toEqual([NEXT_STEP, NEXT_STEP, null])
    expect(touchedFile).toHaveBeenCalledTimes(1)
  })
})

describe('不会有人告诉它的时候不写', () => {
  it.each([
    ['这个工作区从会话里拿掉了', attachedTo({ instance: 'wsi_2' })],
    ['一个都没挂', { kind: 'none' } as const],
    ['都拿掉了', { kind: 'emptied' } as const],
    ['挂的是另一个子目录', attachedTo({ subdirectory: 'docs' })],
    ['挂着的此刻用不了', attachedTo({ standing: { kind: 'unusable', reason: '目录不在了' } })],
    ['读不出挂着哪几个', { kind: 'unreadable', reason: 'x' } as const],
    ['还没读到挂着哪几个', { kind: 'unread' } as const],
    [
      '带它来的那份 DRB 用不了',
      {
        ...attachedTo({}),
        through: { drb: 'd', title: null, unusable: '停了', silent: [] },
      } as SessionResource,
    ],
  ])('%s；挂回来又写', async (_how, resource) => {
    const { become, saves } = page()
    become({ resource })
    const { said } = await saves()
    expect(said).toEqual([null])
    become({ resource: attachedTo({ subdirectory: 'src' }) })
    expect(said).toEqual([null, NEXT_STEP])
    become({ resource })
    expect(said).toEqual([null, NEXT_STEP, null])
  })

  it('会话已归档；撤销归档又写', async () => {
    const { become, saves } = page()
    const { said } = await saves()
    become({ isArchived: true })
    become({ isArchived: false })
    expect(said).toEqual([NEXT_STEP, null, NEXT_STEP])
  })
})
