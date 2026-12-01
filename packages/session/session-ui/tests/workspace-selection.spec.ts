import { describe, expect, it, vi } from 'vitest'
import {
  reasonText,
  sameTarget,
  selectText,
  WorkspaceSelectionStore,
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
  let id = 0
  const client = { 'read-resource-selection': readSelection, 'select-resource': select }
  const store = new WorkspaceSelectionStore(client as never, () => `id-${String((id += 1))}`)
  return { store, readSelection, select }
}

describe('the workspace of a session, as Session answered it last', () => {
  it('a change that took says nothing; a refusal says why, an unknown one as not known', () => {
    const moved = { outcome: 'succeeded', body: { controlId: 'c', directory: '/srv/shop' } }
    expect(selectText(moved as never)).toBeNull()
    expect(
      selectText({ outcome: 'succeeded', body: { controlId: 'c', directory: null } }),
    ).toBeNull()
    expect(selectText({ outcome: 'invalid', body: { reason: 'instance-unavailable' } })).toBe(
      '没有换：这个实例现在用不了',
    )
    expect(selectText({ outcome: 'archived', body: {} })).toBe('没有换：会话已归档')
    expect(selectText({ outcome: 'frozen', body: {} })).toBe('没有换：会话已冻结')
    expect(selectText({ outcome: 'unknown' })).toBe('不知道换没换成，以现在显示的为准')
    expect(selectText({ outcome: 'unavailable' })).toBe('连不上服务，没有换')
    expect(selectText({ outcome: 'not-found', body: {} })).toBe('没有换成：服务端找不到这一轮。')
    expect(selectText({ outcome: 'odd', body: {} } as never)).toBe('没有换成：服务端没有接受。')
    expect(reasonText('something-new')).toBe('现在用不了')
  })

  it('asks the change under an identity of its own, then reads the selection again', async () => {
    const { store, readSelection, select } = storeWith([read('/srv/blog'), read('/srv/shop')])
    await store.load(TENANT, SESSION)
    expect(store.read(TENANT, SESSION)).toMatchObject({ kind: 'read', directory: '/srv/blog' })
    expect(await store.select(TENANT, SESSION, { kind: 'workspace', ...SHOP })).toBeNull()
    expect(select.mock.calls[0]).toEqual([
      {
        tenant: expect.anything(),
        session: SESSION,
        controlId: 'id-1',
        resource: { kind: 'workspace', ...SHOP },
      },
    ])
    expect(readSelection).toHaveBeenCalledTimes(2)
    expect(store.read(TENANT, SESSION)).toMatchObject({ kind: 'read', directory: '/srv/shop' })
  })

  it('a tenant it cannot read is said, and nothing is sent for it', async () => {
    const { store, readSelection, select } = storeWith([])
    await store.load('not a tenant', SESSION)
    expect(store.read('not a tenant', SESSION)).toEqual({ kind: 'unreadable', reason: 'invalid' })
    expect(await store.select('not a tenant', SESSION, null)).toBe(
      '没有送达：读不出当前账户，重新登录再试',
    )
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

describe('the choices handed over, and which one a session stands at', () => {
  it('names the same instance only when both its workspace and its instance agree', () => {
    const other = { workspace: 'wsp_other', instance: 'wsi_shop' }
    const sibling = { workspace: 'wsp_shop', instance: 'wsi_other' }
    expect([
      sameTarget(SHOP, { ...SHOP }),
      sameTarget(SHOP, other),
      sameTarget(SHOP, sibling),
      sameTarget(null, null),
      sameTarget(null, SHOP),
      sameTarget(SHOP, null),
    ]).toEqual([true, false, false, true, false, false])
  })

  it('reads the list of a tenant nobody showed yet, and lists nothing once taken away', async () => {
    const { store } = storeWith([])
    const choice = { ...SHOP, label: 'shop', selectable: true, note: null }
    const withdraw = store.attach({ list: async () => ({ kind: 'listed', choices: [choice] }) })
    expect(store.choices(TENANT)).toEqual({ kind: 'unread' })
    await store.loadChoices(TENANT)
    expect(store.choices(TENANT)).toEqual({ kind: 'listed', choices: [choice] })
    withdraw()
    expect(store.choices(TENANT)).toEqual({ kind: 'absent' })
  })

  it('reads the lists again when the source says they changed, and stops listening once taken away', async () => {
    const { store } = storeWith([])
    const choice = { ...SHOP, label: 'shop', selectable: true, note: null }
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
