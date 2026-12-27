import type { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'
import { shapeProblem } from '@omne-harness/shape'
import { describe, expect, it } from 'vitest'
import {
  HANDED_POINT,
  LAYOUT_POINT,
  RENDER_POINT,
  STYLE_POINT,
  TOKENS_POINT,
  definePart,
  defineRenderPoint,
  tenantScope,
  type Hosted,
} from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'

const send = definePart({
  name: 'notes.send',
  label: '发送按钮',
  summary: '把写好的一条发出去',
  depths: ['style'],
})

async function world() {
  const started = await startShellOf(ReferenceShell)
  let inside: ShellService | undefined
  const module = started.root.plugin({
    name: 'notes-ui',
    inject: ['shell'],
    apply(ctx: Context) {
      send.declare(ctx.shell)
      inside = ctx.shell
    },
  })
  await module
  const styles = () =>
    started.shell
      .changes()
      .standing.filter(each => each.point === STYLE_POINT)
      .map(each => `${each.key} by ${each.by.join('+')}`)
  return { ...started, module, shell: inside!, styles }
}

const red = { base: { color: 'red' } }
const blue = { base: { color: 'blue' } }

describe('a scope a module opens under itself', () => {
  it('holds what is put inside under its own name, and takes it away when it is disposed', async () => {
    const t = await world()
    const hosted = await t.shell.host('guest:a', shell => shell.putStyle('notes.send', red))
    expect(hosted.by).toBe('guest:a')
    expect(t.styles()).toEqual(['notes.send by guest:a'])
    await hosted.dispose()
    expect(t.styles()).toEqual([])
  })

  it('is told the name it really took when another scope of that name is still there', async () => {
    const t = await world()
    const first = await t.shell.host('guest:a', shell => shell.putStyle('notes.send', red))
    const second = await t.shell.host('guest:a', shell => shell.putStyle('nowhere', blue))
    expect(second.by).not.toBe(first.by)
    const refused = t.shell.changes().refused.filter(each => each.by === second.by)
    expect(refused.map(each => each.key)).toEqual(['nowhere'])
    expect(t.shell.changes().refused.filter(each => each.by === first.by)).toEqual([])
  })

  it('leaves nothing behind when what runs inside throws, and says why', async () => {
    const t = await world()
    const opened: Promise<Hosted> = t.shell.host('guest:a', shell => {
      shell.putStyle('notes.send', red)
      throw new Error('broken inside')
    })
    await expect(opened).rejects.toThrow('broken inside')
    expect(t.styles()).toEqual([])
  })

  it('opened after another, takes its place in one step: at no change both stand, and none is left out', async () => {
    const t = await world()
    const first = await t.shell.host('guest:a', shell => shell.putStyle('notes.send', red))
    const seen: string[][] = []
    const stop = t.root.on('dynamis-cordis/changed', () => void seen.push(t.styles()))
    const second = await t.shell.host(
      'guest:a',
      shell => shell.putStyle('notes.send', blue),
      [],
      first,
    )
    await first.dispose()
    stop()
    expect(second.by).toBe(first.by)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter(each => each.length !== 1)).toEqual([])
    const placed = t.shell
      .registry()
      .placed.filter(each => each.point === STYLE_POINT)
      .map(each => JSON.stringify(each.item))
    expect(placed).toHaveLength(1)
    expect(placed[0]).toContain('blue')
    await second.dispose()
    expect(t.styles()).toEqual([])
  })

  it('leaves with the module that opened it', async () => {
    const t = await world()
    await t.shell.host('guest:a', shell => shell.putStyle('notes.send', red))
    await t.module.dispose()
    expect(t.styles()).toEqual([])
  })
})

describe('what the shell hands the loader of plugins', () => {
  it('gives a form for its three points, each saying in a shape what the author writes, and none for a drawing', async () => {
    const t = await world()
    for (const point of [TOKENS_POINT, STYLE_POINT, LAYOUT_POINT])
      expect(shapeProblem(t.shell.guestForm(point)?.takes), point).toBeNull()
    expect(t.shell.guestForm(RENDER_POINT)).toBeUndefined()
    expect(t.shell.guestForm('notes.nowhere')).toBeUndefined()
  })

  it('makes the item of a point from the data, with the files of the plugin; refuses data of the wrong shape', async () => {
    const t = await world()
    const tokens = t.shell.guestForm(TOKENS_POINT)
    expect(tokens?.form({ '--omne-accent': 'teal' }, { key: 'shell.app', files: '/p/v/' })).toEqual(
      {
        tokens: { '--omne-accent': 'teal' },
        files: '/p/v/',
      },
    )
    expect(() => tokens?.form(['x'], { key: 'shell.app' })).toThrow(
      'the data is not a record of names and values',
    )
    expect(t.shell.guestForm(LAYOUT_POINT)?.form(['b', 'a'], { key: 'shell.pages' })).toEqual({
      order: ['b', 'a'],
    })
  })
})

describe('what the tree of the interface has now', () => {
  it('is its points and its parts by name, each with what it is; a part that leaves is no longer there', async () => {
    const t = await world()
    const card = defineRenderPoint({
      title: 'test',
      name: 'notes.card',
      key: 'the kind',
      summary: 'A note.',
    })
    card.declare(t.shell)
    const told = t.shell.described()
    expect(told.parts).toEqual([
      {
        name: 'notes.send',
        label: '发送按钮',
        summary: '把写好的一条发出去',
        depths: ['style'],
        within: null,
      },
    ])
    const names = told.points.map(point => point.name)
    expect(names).toEqual([...names].sort())
    expect(names).toEqual(expect.arrayContaining(['notes.card', 'shell.pages', 'shell.part-style']))
    const told_card = told.points.find(point => point.name === 'notes.card')
    expect(told_card).toMatchObject({
      name: 'notes.card',
      summary: 'A note.',
      contract: { name: 'notes.card', tree: 'client', key: 'the kind', binding: 'run' },
    })
    expect(told_card).not.toHaveProperty('dataKeys')
    await t.module.dispose()
    expect(t.shell.described().parts).toEqual([])
  })

  it('lists pieces put on plugin.handed in alphabetical order and withdraws them when their module leaves', async () => {
    const t = await world()
    expect(t.shell.handedPieces()).toEqual([])
    const late = t.root.plugin({
      name: 'late-pieces',
      inject: ['shell'],
      apply(ctx: Context) {
        ctx.shell.putItem(
          { point: HANDED_POINT, key: 'ui.Zebra' },
          { value: 'z', kind: 'part', says: 'Zebra(): ReactNode' },
        )
        ctx.shell.putItem(
          { point: HANDED_POINT, key: 'alpha' },
          { value: 'a', kind: 'value', says: 'const alpha: string' },
        )
      },
    })
    await late.await()
    expect(t.shell.handedPieces().map(p => p.name)).toEqual(['alpha', 'ui.Zebra'])
    expect(t.shell.handedPieces()[0]?.piece).toEqual({
      value: 'a',
      kind: 'value',
      says: 'const alpha: string',
    })
    t.shell.putItem(
      { point: HANDED_POINT, key: 'tenantOnly' },
      { value: 't', kind: 'value', says: 'ignored tenant piece' },
      ['tenant', 't1'],
    )
    expect(t.shell.handedPieces().map(p => p.name)).toEqual(['alpha', 'ui.Zebra'])
    await late.dispose()
    expect(t.shell.handedPieces()).toEqual([])

    class UnreadableShell extends ReferenceShell {
      override registry() {
        const reg = super.registry()
        return {
          ...reg,
          placed: reg.placed.filter(each => each.key !== HANDED_POINT),
        } as never
      }
    }
    const empty = await startShellOf(UnreadableShell)
    expect(empty.shell.handedPieces()).toEqual([])
  })

  it('passes the exact spot to wrapTenantDrawing in drawn and drawnAt, and isolates throwing adoption watchers', async () => {
    const spots: unknown[] = []
    class SpottingShell extends ReferenceShell {
      constructor(ctx: Context) {
        super(ctx)
        this.tenant = 't1'
      }
      protected override wrapTenantDrawing(
        plugin: string | undefined,
        drawn: ReactNode,
        spot?: Readonly<{ point: string; key: string; id: string }>,
      ) {
        spots.push([plugin, spot])
        return drawn
      }
    }
    const started = await startShellOf(SpottingShell)
    const openSend = definePart({
      name: 'notes.open-send',
      label: '按钮',
      summary: '开 render',
      depths: ['render'],
    })
    const card = defineRenderPoint({
      title: '卡',
      name: 'notes.spot-card',
      key: 'kind',
      summary: 'Card.',
    })
    await started.root.plugin({
      name: 'notes-ui',
      inject: ['shell'],
      apply(ctx: Context) {
        openSend.declare(ctx.shell)
        card.declare(ctx.shell)
      },
    })
    const scope = tenantScope('t1')
    await started.shell.host(
      'plugin:spotter',
      inside => {
        inside.putRender('notes.open-send', () => 'part-drawn', scope)
        card.put(inside, 'k1', () => 'card-drawn', scope)
      },
      scope,
    )
    expect(started.shell.drawn('notes.open-send', () => 'fallback', {})).toBe('part-drawn')
    expect(started.shell.drawnAt('notes.spot-card', 'k1', {}, () => 'fallback')).toBe('card-drawn')
    expect(spots).toEqual([
      ['spotter', { point: RENDER_POINT, key: 'notes.open-send', id: '' }],
      ['spotter', { point: 'notes.spot-card', key: 'k1', id: '' }],
    ])

    let notified = 0
    started.shell.watchAdoptions(() => {
      notified += 1
    })
    await started.shell.host(
      'plugin:crashing',
      inside => {
        card.put(
          inside,
          'k2',
          () => {
            throw new Error('draw boom')
          },
          scope,
        )
      },
      scope,
    )
    expect(started.shell.drawnAt('notes.spot-card', 'k2', {}, () => 'fallback')).toBe('fallback')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(notified).toBeGreaterThan(0)
  })

  it('answers one and the same drawing for as long as its item stands, whatever else is put, and another for another item', async () => {
    const picks: unknown[] = []
    class PickingShell extends ReferenceShell {
      protected override fallingBack<D>(pick: () => D | undefined) {
        picks.push(pick())
        return null
      }
    }
    const { shell, root } = await startShellOf(PickingShell)
    const card = defineRenderPoint({
      title: '卡',
      name: 'notes.kept-card',
      key: 'kind',
      summary: 'Card.',
    })
    await root.plugin({
      name: 'notes-ui',
      inject: ['shell'],
      apply: (ctx: Context) => void card.declare(ctx.shell),
    })
    const scope = tenantScope('t1')
    const put = (name: string, key: string) =>
      shell.host(name, inside => void card.put(inside, key, () => name, []), scope)
    const look = () => {
      shell.drawnAt('notes.kept-card', 'k1', {}, () => 'fallback')
      return picks.at(-1)
    }
    const first = await put('plugin:first', 'k1')
    const stood = look()
    expect(stood).toMatchObject({ by: ['plugin:first'] })
    await put('plugin:other', 'k2')
    expect(look()).toBe(stood)
    await first.dispose()
    expect(look()).toBeUndefined()
    await put('plugin:second', 'k1')
    expect(look()).toMatchObject({ by: ['plugin:second'] })
  })
})
