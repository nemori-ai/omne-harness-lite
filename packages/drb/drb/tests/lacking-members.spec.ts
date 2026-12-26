import { describe, expect, it } from 'vitest'
import type { Availability, DrbId, ResourceKind, Selection } from '@omne-harness/drb-contract'
import { directoryKind } from '../src/testing/index.ts'
import { ASKER, dir, inner, PERSON, valueOf, world } from './world.ts'

const NOW = {
  ready: { state: 'ready' },
  missing: { state: 'missing', condition: 'it is not checked out', next: 'check it out' },
  unavailable: { state: 'unavailable', reason: 'no such workspace' },
  unread: { state: 'basis-unavailable', reason: 'its owner is away' },
} as const satisfies Record<string, Availability>
type Now = keyof typeof NOW | 'throws'
const EVERY: readonly Now[] = ['ready', 'missing', 'unavailable', 'unread', 'throws']

/** Directories that answer as the test sets them, by their path. */
function standing() {
  const now = new Map<string, Now>()
  const base = directoryKind()
  const of = (path: string) => now.get(path) ?? 'ready'
  const kind: ResourceKind = {
    ...base,
    async availability(ref) {
      const at = of(ref.identity)
      if (at === 'throws') throw new Error('gone away')
      return NOW[at]
    },
    async contributes(ref, asker) {
      const at = of(ref.identity)
      if (at === 'unread' || at === 'throws') throw new Error('gone away')
      return at === 'ready' ? base.contributes(ref, asker) : { roots: [], layer: [] }
    },
  }
  const w = world([], { kinds: { workspace: kind } })
  const membersOf = async (id: DrbId) => {
    const selection = valueOf(await w.services.selection.of(ASKER, id))
    if (selection.state !== 'usable') throw new Error(selection.reason)
    return selection
  }
  return { ...w, now, membersOf }
}
type Usable = Extract<Selection, { state: 'usable' }>
const mainOf = ({ members }: Usable) => members.find(each => each.directory === true)
const close = async (w: ReturnType<typeof standing>, id: DrbId, how: 'release' | 'delete') => {
  const { basis } = valueOf(await w.services.close.impact(ASKER, id, how))
  valueOf(await w.services.close[how](ASKER, PERSON, id, basis))
}

describe('a member of a selection that gives nothing now', () => {
  it('takes away only what it gives, and says which of the four ways it lacks', async () => {
    const w = standing()
    const id = await w.make('Site', [
      ['shop', dir('/shop')],
      ['docs', dir('/docs')],
    ])
    const seen: unknown[] = []
    for (const now of EVERY) {
      w.now.set('/shop', now)
      const { members, roots, layer } = await w.membersOf(id)
      expect(roots.map(each => each.directory)).toEqual(
        now === 'ready' ? ['/shop', '/docs'] : ['/docs'],
      )
      expect(layer.length).toBe(roots.length)
      expect(members[1]?.gave.state).toBe('given')
      const gave = members[0]?.gave
      seen.push(gave !== undefined && 'reason' in gave ? [gave.state, gave.reason] : gave?.state)
    }
    const threw = 'the resource kind "workspace" did not answer: gone away'
    expect(seen).toEqual([
      'given',
      ['missing', 'it is not checked out; check it out'],
      ['unavailable', 'no such workspace'],
      ['unread', threw],
      ['unread', threw],
    ])
  })

  it('leaves the main workspace where the definition puts it, whatever each of them answers', async () => {
    const w = standing()
    const inside = await w.make('Inside', [
      ['shop', dir('/shop')],
      ['docs', dir('/docs')],
    ])
    const id = await w.make('Site', [
      ['odd', { kind: 'broken', identity: 'b' }],
      ['inside', inner(inside)],
      ['blog', dir('/blog')],
    ])
    for (const shop of EVERY)
      for (const docs of EVERY)
        for (const blog of EVERY) {
          w.now.set('/shop', shop).set('/docs', docs).set('/blog', blog)
          expect(mainOf(await w.membersOf(id))?.from).toEqual(['m2', 'm1'])
        }
    w.now.clear()
    await close(w, inside, 'release')
    const released = await w.membersOf(id)
    expect(mainOf(released)).toMatchObject({
      from: ['m2', 'm1'],
      within: inside,
      gave: { state: 'unavailable', reason: expect.stringContaining('was released') },
    })
    expect(released.roots.map(each => each.directory)).toEqual(['/blog'])
  })

  it('keeps the place of a DRB that is gone as one that may have been the main one, and says it cannot be told', async () => {
    const w = standing()
    const inside = await w.make('Inside', [['shop', dir('/shop')]])
    const id = await w.make('Site', [
      ['inside', inner(inside)],
      ['blog', dir('/blog')],
    ])
    await close(w, inside, 'delete')
    expect(mainOf(await w.membersOf(id))).toMatchObject({
      from: ['m1'],
      ref: inner(inside),
      gave: { state: 'unread', reason: expect.stringContaining('no longer there') },
    })
  })
})
