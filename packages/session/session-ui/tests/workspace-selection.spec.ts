import { describe, expect, it, vi } from 'vitest'
import { reasonText } from '../src/model/resource-reasons.ts'
import {
  selectAnswer,
  WorkspaceSelectionStore,
  type WorkspaceChoice,
} from '../src/model/workspace-selection.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_a'
const SHOP = { workspace: 'wsp_shop', instance: 'wsi_shop' }
const read = (directory: string | null, workspace: typeof SHOP | null = SHOP) => ({
  outcome: 'succeeded' as const,
  body: {
    resource: workspace === null ? null : { kind: 'workspace' as const, ...workspace },
    state: 'attached' as const,
    directory,
    roots: [],
    reason: null,
    revision: '3',
  },
})

function storeWith(reads: readonly unknown[], change: unknown = read('/srv/shop')) {
  const readSelection = vi.fn(async () => reads[readSelection.mock.calls.length - 1])
  const select = vi.fn(async () => change)
  const client = { 'read-resource-selection': readSelection, 'select-resource': select }
  const store = new WorkspaceSelectionStore(client as never)
  return { store, readSelection, select }
}

describe('the workspace of a session, as Session answered it last', () => {
  it('tells apart done, refused with why, changed elsewhere by now, and not known', () => {
    const answerOf = (answer: object) => selectAnswer(answer as never)
    expect(answerOf({ outcome: 'succeeded', body: { controlId: 'c', directory: null } })).toEqual({
      kind: 'done',
    })
    expect(answerOf({ outcome: 'conflict', body: {} })).toEqual({ kind: 'changed' })
    for (const outcome of ['unknown', 'uncertain'])
      expect(answerOf({ outcome })).toEqual({ kind: 'unknown' })
    expect(answerOf({ outcome: 'invalid', body: { reason: 'not-in-use' } })).toEqual({
      kind: 'refused',
      text: '这份 DRB 不在用',
    })
    expect(answerOf({ outcome: 'not-found', body: {} })).toMatchObject({ text: '找不到这个会话' })
    expect(answerOf({ outcome: 'odd', body: {} })).toMatchObject({ text: '服务端没有接受' })
    expect(reasonText('something-new')).toBe('原因没有给出')
  })

  it('sends the change under the request it is given with what was shown, then reads the selection again', async () => {
    const { store, readSelection, select } = storeWith([read('/srv/blog'), read('/srv/shop')])
    await store.load(TENANT, SESSION)
    const resource = { kind: 'workspace', ...SHOP } as const
    await store.select(TENANT, SESSION, resource, 'request')
    expect(select.mock.calls[0]).toEqual([
      {
        tenant: expect.anything(),
        session: SESSION,
        controlId: 'request',
        resource,
        seen: { resource, emptied: false },
      },
    ])
    expect(readSelection).toHaveBeenCalledTimes(2)
    expect(store.read(TENANT, SESSION)).toMatchObject({ kind: 'read', directory: '/srv/shop' })
  })

  it('says nothing was seen when the selection was not read', async () => {
    const { store, select } = storeWith([{ outcome: 'denied' }, read('/srv/shop')])
    await store.load(TENANT, SESSION)
    await store.select(TENANT, SESSION, null, 'request')
    expect(select.mock.calls[0]).toEqual([expect.not.objectContaining({ seen: expect.anything() })])
  })

  it('a tenant it cannot read is said, and nothing is sent for it', async () => {
    const { store, readSelection, select } = storeWith([])
    await store.load('not a tenant', SESSION)
    expect(store.read('not a tenant', SESSION)).toEqual({ kind: 'unreadable', reason: 'invalid' })
    expect(await store.select('not a tenant', SESSION, null, 'request')).toEqual({
      kind: 'refused',
      text: '读不出当前账户，重新登录再试',
    })
    expect([readSelection.mock.calls.length, select.mock.calls.length]).toEqual([0, 0])
  })

  it('a read that does not arrive is shown as unreadable, and listeners hear each answer', async () => {
    const { store } = storeWith([{ outcome: 'denied' }])
    const heard = vi.fn()
    store.subscribe(TENANT, SESSION, heard)
    await store.load(TENANT, SESSION)
    expect(store.read(TENANT, SESSION)).toEqual({ kind: 'unreadable', reason: 'denied' })
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('a read overtaken by a later one', () => {
  const at = (directory: string) => read(directory)
  function heldStore() {
    const answers: ((value: unknown) => void)[] = []
    const client = {
      'read-resource-selection': () => new Promise(resolve => answers.push(resolve)),
      'select-resource': async () => ({
        outcome: 'succeeded',
        body: { controlId: 'c', directory: null },
      }),
    }
    const store = new WorkspaceSelectionStore(client as never)
    const directory = () => {
      const view = store.read(TENANT, SESSION)
      return view.kind === 'read' ? view.directory : null
    }
    return { store, answers, directory }
  }
  const settled = () => new Promise(resolve => setTimeout(resolve))

  it('a change ends with what was read after it, though a later read is still on its way', async () => {
    const { store, answers, directory } = heldStore()
    void store.load(TENANT, SESSION)
    await settled()
    answers[0]!(at('/srv/blog'))
    await settled()
    const changing = store.select(TENANT, SESSION, { kind: 'workspace', ...SHOP }, 'request')
    await settled()
    void store.load(TENANT, SESSION)
    await settled()
    answers[1]!(at('/srv/shop'))
    await changing
    expect(directory()).toBe('/srv/shop')
    answers[2]!(at('/srv/later'))
    await settled()
    expect(directory()).toBe('/srv/later')
  })

  it('an earlier read that arrives after a later one is not shown over it', async () => {
    const { store, answers, directory } = heldStore()
    const first = store.load(TENANT, SESSION)
    void store.load(TENANT, SESSION)
    await settled()
    answers[1]!(at('/srv/shop'))
    await settled()
    answers[0]!(at('/srv/blog'))
    await first
    expect(directory()).toBe('/srv/shop')
  })
})

describe('the choices handed over', () => {
  it('reads the list of a tenant nobody showed yet, and lists nothing once taken away', async () => {
    const { store } = storeWith([])
    const choice: WorkspaceChoice = {
      ...SHOP,
      label: 'shop',
      path: '/srv/shop',
      selectable: true,
      note: null,
    }
    const withdraw = store.attach({ list: async () => ({ kind: 'listed', choices: [choice] }) })
    expect(store.choices(TENANT)).toEqual({ kind: 'unread' })
    await store.loadChoices(TENANT)
    expect(store.choices(TENANT)).toEqual({ kind: 'listed', choices: [choice] })
    withdraw()
    expect(store.choices(TENANT)).toEqual({ kind: 'absent' })
  })

  it('reads the lists again when the source says they changed, and stops listening once taken away', async () => {
    const { store } = storeWith([])
    const choice: WorkspaceChoice = {
      ...SHOP,
      label: 'shop',
      path: '/srv/shop',
      selectable: true,
      note: null,
    }
    let listed: readonly (typeof choice)[] = []
    let tell: () => void = () => {}
    let stopped = 0
    const withdraw = store.attach({
      list: async () => ({ kind: 'listed', choices: listed }),
      changed: listener => {
        tell = listener
        return () => void (stopped += 1)
      },
    })
    store.subscribeChoices(TENANT, () => {})
    await store.loadChoices(TENANT)
    expect(store.choices(TENANT)).toEqual({ kind: 'listed', choices: [] })
    listed = [choice]
    tell()
    await vi.waitFor(() =>
      expect(store.choices(TENANT)).toEqual({ kind: 'listed', choices: [choice] }),
    )
    withdraw()
    expect(stopped).toBe(1)
    expect(store.choices(TENANT)).toEqual({ kind: 'absent' })
  })

  it('keeps each session apart, and a listener that left hears nothing more', async () => {
    const { store } = storeWith([read('/srv/a'), read('/srv/b'), read('/srv/a2')])
    const heard = vi.fn()
    const leave = store.subscribe(TENANT, 'ses_a', heard)
    await store.load(TENANT, 'ses_a')
    await store.load(TENANT, 'ses_b')
    expect(store.read(TENANT, 'ses_a')).toMatchObject({ directory: '/srv/a' })
    expect(store.read(TENANT, 'ses_b')).toMatchObject({ directory: '/srv/b' })
    expect(heard).toHaveBeenCalledTimes(1)
    leave()
    await store.load(TENANT, 'ses_a')
    expect(store.read(TENANT, 'ses_a')).toMatchObject({ directory: '/srv/a2' })
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
