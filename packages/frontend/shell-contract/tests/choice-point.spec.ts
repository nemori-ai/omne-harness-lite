import type { Context, Fiber } from '@deepseek-ai/cordis'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { defineChoicePoint, tenantScope, type NotDrawn } from '@omne-harness/shell-contract'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'

type Note = Readonly<{ text: string }>
type Says = Readonly<{ whole?: boolean }>

const views = defineChoicePoint<Note, Says>({
  name: 'notes.views',
  key: 'the ending of the name of the note',
  title: 'test',
  summary: 'How a note is drawn.',
  subject: 'the note',
  example: 'none',
  carries: { whole: { shape: { kind: 'boolean' }, says: 'true to be given all of it' } },
})

const ALICE = '{"organization":"org_1","account":"acc_alice"}'

const drawing = (id: string, says = id) => ({
  id,
  title: `title ${id}`,
  render: ({ subject }: Readonly<{ subject: Note }>) => `${says}:${subject.text}`,
})

async function world() {
  const started = await startShellOf(ReferenceShell)
  started.shell.tenant = ALICE
  const place = async (name: string, apply: (ctx: Context) => void): Promise<Fiber> => {
    const fiber = started.root.plugin({ name, inject: ['shell'], apply })
    await fiber
    return fiber
  }
  const plugin = (name: string, key: string, item: object, id: string, rank = 0) =>
    started.shell.host(
      `plugin:${name}`,
      inside =>
        void inside.putItem({ point: views.name, key, id, rank }, item, tenantScope(ALICE), true),
      tenantScope(ALICE),
    )
  const draw = (key: string, id: string) => {
    let told: NotDrawn | null | undefined
    const drawn = views.draw(started.shell, { key, id }, { text: 'n' }, why => {
      told = why
      return 'generic'
    })
    return { drawn, told }
  }
  const ids = (...keys: string[]) => {
    const read = views.choices(started.shell, keys)
    return read.kind === 'read' ? read.choices.map(each => `${each.key} ${each.id}`) : read.kind
  }
  return { ...started, place, plugin, draw, ids }
}

describe('a point whose host names the drawing', () => {
  it('a rank a plugin gives its drawing moves it past no other: they stand by their ids', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => void views.declare(ctx.shell))
    await w.plugin('last', '.md', drawing('z'), 'z', -5)
    await w.plugin('first', '.md', drawing('a'), 'a', 5)
    expect(w.ids('.md')).toEqual(['.md a', '.md z'])
  })

  it('several drawings with ids of their own stand on one key and are no conflict', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => {
      views.declare(ctx.shell)
      views.put(ctx.shell, '.md', { ...drawing('read'), whole: true }, { lock: true })
    })
    await w.plugin('fancy', '.md', drawing('fancy'), 'fancy')
    const read = views.choices(w.shell, ['.md'])
    expect(read).toMatchObject({
      kind: 'read',
      conflicts: [],
      choices: [
        { key: '.md', id: 'fancy', title: 'title fancy', by: { kind: 'plugin', name: 'fancy' } },
        { key: '.md', id: 'read', title: 'title read', by: { kind: 'official' } },
      ],
    })
    if (read.kind === 'read') expect(read.choices[1]?.item.whole).toBe(true)
    expect(w.draw('.md', 'fancy').drawn).toBe('fancy:n')
    expect(w.draw('.md', 'read').drawn).toBe('read:n')
  })

  it('the order is that of the keys asked for, then of the ids: whoever came first changes nothing', async () => {
    const spots = fc.uniqueArray(
      fc.record({
        key: fc.constantFrom('.a', '.b', '.c'),
        id: fc.constantFrom('x', 'y', 'Z', 'é'),
      }),
      { selector: ({ key, id }) => `${key} ${id}`, minLength: 1, maxLength: 8 },
    )
    await fc.assert(
      fc.asyncProperty(spots, fc.shuffledSubarray(['.a', '.b', '.c']), async (all, keys) => {
        const orders = [all, all.toReversed()]
        const seen = await Promise.all(
          orders.map(async order => {
            const w = await world()
            await w.place('notes-ui', ctx => views.declare(ctx.shell))
            for (const [at, { key, id }] of order.entries())
              await w.plugin(`p${String(at)}`, key, drawing(id), id)
            return w.ids(...keys)
          }),
        )
        const due = keys.flatMap(key =>
          all
            .filter(each => each.key === key)
            .map(each => each.id)
            .sort((left, right) => (left < right ? -1 : 1))
            .map(id => `${key} ${id}`),
        )
        expect(seen).toEqual([due, due])
      }),
      { numRuns: 25 },
    )
  })

  it('two plugins with one id on one key are a conflict: neither is a choice, and both are named', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => views.declare(ctx.shell))
    await w.plugin('beta', '.md', drawing('same', 'b'), 'same')
    await w.plugin('alpha', '.md', drawing('same', 'a'), 'same')
    const by = [
      { kind: 'plugin', name: 'alpha' },
      { kind: 'plugin', name: 'beta' },
    ]
    expect(views.choices(w.shell, ['.md'])).toEqual({
      kind: 'read',
      choices: [],
      conflicts: [{ key: '.md', id: 'same', by }],
    })
    expect(w.draw('.md', 'same')).toEqual({ drawn: 'generic', told: { kind: 'conflict', by } })
  })

  it('a locked drawing of the application keeps its place, and another id stands beside it', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => {
      views.declare(ctx.shell)
      views.put(ctx.shell, '.md', drawing('read'), { lock: true })
    })
    await w.plugin('loud', '.md', drawing('read', 'stolen'), 'read')
    expect(w.draw('.md', 'read').drawn).toBe('read:n')
    expect(w.ids('.md')).toEqual(['.md read'])
  })

  it('one that is not there draws the generic and says it is absent; once withdrawn too', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => views.declare(ctx.shell))
    const absent = { drawn: 'generic', told: { kind: 'absent' } }
    expect(w.draw('.md', 'gone')).toEqual(absent)
    const hosted = await w.plugin('here', '.md', drawing('here'), 'here')
    expect(w.draw('.md', 'here').drawn).toBe('here:n')
    await hosted.dispose()
    expect(w.draw('.md', 'here')).toEqual(absent)
  })

  it('one that throws draws the generic with who put it and why, and the tree tells of that drawing', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => views.declare(ctx.shell))
    const broken = {
      ...drawing('broken'),
      render: () => {
        throw new Error('no such shape')
      },
    }
    await w.plugin('shaky', '.md', broken, 'broken')
    expect(w.draw('.md', 'broken')).toEqual({
      drawn: 'generic',
      told: {
        kind: 'threw',
        by: { kind: 'plugin', name: 'shaky' },
        title: 'title broken',
        reason: 'no such shape',
      },
    })
    expect(w.shell.described().troubles).toEqual([
      expect.objectContaining({ point: 'notes.views', key: '.md', id: 'broken' }),
    ])
  })

  it('a drawing that asks for the generic is told no reason', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => views.declare(ctx.shell))
    const around = {
      ...drawing('around'),
      render: ({ generic }: Readonly<{ generic: () => unknown }>) => `(${String(generic())})`,
    }
    await w.plugin('framing', '.md', around, 'around')
    expect(w.draw('.md', 'around')).toEqual({ drawn: '(generic)', told: null })
  })

  it('a point nobody declared cannot be read: it says so and is not empty', async () => {
    const w = await world()
    const read = views.choices(w.shell, ['.md'])
    expect(read.kind).toBe('unavailable')
    expect(w.draw('.md', 'read')).toEqual({ drawn: 'generic', told: read })
  })

  it('gives the same answer until something in it changes, whatever else changes on the tree', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => views.declare(ctx.shell))
    await w.plugin('here', '.md', drawing('here'), 'here')
    const before = views.choices(w.shell, ['.md'])
    await w.plugin('elsewhere', '.txt', drawing('other'), 'other')
    expect(views.choices(w.shell, ['.md'])).toBe(before)
    await w.plugin('beside', '.md', drawing('beside'), 'beside')
    expect(views.choices(w.shell, ['.md'])).not.toBe(before)
  })

  it('what is put there is nothing attached to a place', async () => {
    const w = await world()
    await w.place('notes-ui', ctx => {
      views.declare(ctx.shell)
      views.put(ctx.shell, '.md', drawing('read'))
    })
    expect(w.shell.items('attached')).toEqual([])
  })
})
