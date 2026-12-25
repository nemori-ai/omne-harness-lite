import { describe, expect, it } from 'vitest'
import {
  markReadonly,
  type Contribution,
  type DrbId,
  type ResourceKind,
} from '@omne-harness/drb-contract'
import { directoryKind } from '../src/testing/index.ts'
import { AGENT, ASKER, dir, inner, PERSON, role, valueOf, world } from './world.ts'

const plain: ResourceKind = {
  ...directoryKind(),
  contributes: async () => ({ roots: [], layer: [] }),
}
delete (plain as { directory?: true }).directory
const NOTE = { kind: 'note', identity: 'n1' }

const directories = async (w: ReturnType<typeof world>, id: DrbId) =>
  valueOf(await w.services.manage.show(ASKER, id)).drb.definition.members.map(
    ({ role, directory }) => [role.name, directory ?? false],
  )

it('what may keep other directories from being written is kept with the member as its kind says when it is added, wherever it is attached', async () => {
  const base = directoryKind()
  let away = false
  const kind: ResourceKind = {
    ...base,
    async resolve(ref, asker) {
      if (away) return { state: 'basis-unavailable', reason: 'away' }
      const found = await base.resolve(ref, asker)
      return found.state === 'found' && ref.identity.startsWith('/copy')
        ? { ...found, bars: true }
        : found
    },
  }
  const w = world([], { kinds: { workspace: kind, note: plain } })
  const barsIn = async (id: DrbId) =>
    valueOf(await w.services.manage.show(ASKER, id)).drb.definition.members.map(
      ({ bars }) => bars ?? false,
    )
  const id = await w.make('Site', [
    ['copy', dir('/copy')],
    ['site', dir('/site')],
    ['note', NOTE],
  ])
  expect(await barsIn(id)).toEqual([true, false, false])
  const told = { name: 'copy', directories: ['/src'], attached: false }
  w.ports.marks.set('session-0', [{ ...told, mark: `${id}/m1#bars` }])
  const { held } = valueOf(await w.services.attached.read(ASKER, 'session-0'))
  expect(held).toEqual([{ ...told, mark: `${id}/m1#bars`, over: [] }])
  const selected = valueOf(await w.services.selection.of(ASKER, id))
  expect(selected.state === 'usable' && selected.members.map(each => each.bars)).toEqual([
    true,
    undefined,
    undefined,
  ])

  // A session that selected it by itself: what was selected first is written down with it, and as one that may while it cannot be told.
  for (const [first, silent] of [
    ['/copy/1', false],
    ['/site', true],
    ['/site', false],
  ] as const) {
    w.ports.selected.clear()
    w.ports.resources.set('session-1', dir(first))
    away = silent
    const { seen } = valueOf(await w.services.attached.read(ASKER, 'session-1'))
    const what = markReadonly(dir('/docs'), true)
    const operation = { kind: 'set-readonly', what: dir(first), readonly: true } as const
    const change = silent ? operation : ({ kind: 'attach', what } as const)
    const input = { operation: change, seen, request: `${first} ${String(silent)}` }
    const done = await w.services.attached.change(ASKER, PERSON, 'session-1', input)
    away = false
    if (silent) {
      const drb = w.ports.selected.get('session-1')!
      expect([done.kind, await barsIn(drb)]).toEqual(['done', [true]])
      continue
    }
    const drb = w.ports.selected.get('session-1')!
    expect(await barsIn(drb)).toEqual([first.startsWith('/copy'), false])
  }
})

describe('whether a member gives a directory', () => {
  it('is kept with the member when it is made, added or taken over from another DRB, as its kind says', async () => {
    const w = world([], { kinds: { note: plain } })
    const other = await w.make('Other', [])
    const id = await w.make('Site', [
      ['note', NOTE],
      ['site', dir('/site')],
      ['other', inner(other)],
    ])
    expect(await directories(w, id)).toEqual([
      ['note', false],
      ['site', true],
      ['other', false],
    ])
    const add = [
      { ref: dir('/docs'), role: role('docs'), at: 0 },
      { ref: NOTE, role: role('again') },
    ]
    valueOf(await w.services.manage.adjust(ASKER, AGENT, id, 1, { add }))
    expect(await directories(w, id)).toEqual([
      ['docs', true],
      ['note', false],
      ['site', true],
      ['other', false],
      ['again', false],
    ])
    const derived = await w.services.manage.derive(ASKER, AGENT, {
      from: id,
      keep: [{ member: 'm2' as never }, { member: 'm1' as never }],
      reference: false,
      add: [],
      title: 'Copy',
      purpose: '',
      scope: '',
      request: 'copy',
    })
    expect(await directories(w, valueOf(derived).drb.id)).toEqual([
      ['site', true],
      ['note', false],
    ])
  })
})

describe('what a kind gives a session', () => {
  const root = { directory: '/x', name: 'x', writable: true, scope: {} }
  const gaveOf = async (over: Partial<ResourceKind>, roots: unknown) => {
    const given = async () => ({ roots, layer: [] }) as Contribution
    const kind = { ...plain, ...over, contributes: given }
    const w = world([], { kinds: { odd: kind } })
    const id = await w.make('Odd', [['odd', { kind: 'odd', identity: 'o' }]])
    const selection = valueOf(await w.services.selection.of(ASKER, id))
    return selection.state === 'usable' ? selection.members[0]?.gave.state : selection.reason
  }

  it('is taken when its kind says it gives directories and each has a name and says whether it can be written', async () => {
    expect(await gaveOf({ directory: true }, [root])).toBe('given')
    expect(await gaveOf({ directory: true }, [{ ...root, writable: false }])).toBe('given')
    expect(await gaveOf({}, [])).toBe('nothing')
  })

  it.each([
    ['a directory of a kind that does not say it gives any', {}, [root]],
    ['no name', { directory: true }, [{ directory: '/x', writable: true, scope: {} }]],
    ['not whether it can be written', { directory: true }, [{ directory: '/x', name: 'x' }]],
    ['no directory', { directory: true }, [{ name: 'x', writable: true, scope: {} }]],
    ['no object', { directory: true }, [null]],
  ] as const)('counts as no answer with %s', async (_what, over, roots) => {
    expect(await gaveOf(over, roots)).toBe('unread')
  })
})
