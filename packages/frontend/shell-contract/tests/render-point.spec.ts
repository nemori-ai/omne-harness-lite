import { Context, type Fiber } from '@deepseek-ai/cordis'
import { deployment, render as text, tree, type Registry } from '@omne-harness/dynamis'
import { describe, expect, it } from 'vitest'
import {
  FELL_BACK,
  defineRenderPoint,
  tenantScope,
  type KeyRender,
} from '@omne-harness/shell-contract'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'

type Call = Readonly<{ name: string; state: string }>

const calls = defineRenderPoint<Call>({
  title: 'test',
  name: 'notes.tool-call',
  key: 'the name of the tool',
  summary: 'How a call of one tool is drawn.',
})

const ALICE = '{"organization":"org_1","account":"acc_alice"}'
const BOB = '{"organization":"org_1","account":"acc_bob"}'
const alice = tenantScope(ALICE)

function place(root: Context, name: string, put: (ctx: Context) => void): Fiber {
  return root.plugin({ name, inject: ['shell'], apply: put })
}

async function world() {
  const started = await startShellOf(ReferenceShell)
  started.shell.tenant = ALICE
  await place(started.root, 'notes-ui', ctx => calls.declare(ctx.shell))
  const draw = (name: string, state = 'done') =>
    calls.draw(started.shell, name, { name, state }, () => `generic:${name}:${state}`)
  return { ...started, draw }
}

const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5))
const diff: KeyRender<Call> = ({ subject }) => `diff:${subject.state}`

describe('a point that draws by key', () => {
  it('draws the generic drawing of the host on a key nobody put a drawing on', async () => {
    const w = await world()
    expect(w.draw('files.write')).toBe('generic:files.write:done')
  })

  it('draws what is put on the key: it is given the tenant, the subject and the generic drawing', async () => {
    const w = await world()
    const seen: unknown[] = []
    await place(
      w.root,
      'files-ui',
      ctx =>
        void calls.put(ctx.shell, 'files.write', given => {
          seen.push(given.scope, given.subject)
          return `mine around (${String(given.generic())})`
        }),
    )
    expect(w.draw('files.write', 'running')).toBe('mine around (generic:files.write:running)')
    expect(seen).toEqual([ALICE, { name: 'files.write', state: 'running' }])
    expect(w.draw('shell.run')).toBe('generic:shell.run:done')
  })

  it('what else a drawing says is what the point asks about, and the host reads it off the one that stands', async () => {
    const quick = defineRenderPoint<Call>({
      title: 'test',
      name: 'notes.quick',
      key: 'the name of the tool',
      summary: 'How a call is drawn.',
      carries: { early: { shape: { kind: 'boolean' }, says: 'true to be drawn early' } },
    })
    expect(quick.contract.item).toMatchObject({
      shape: {
        fields: {
          render: {},
          early: { shape: { kind: 'boolean' }, says: 'true to be drawn early', optional: true },
        },
      },
    })
    const w = await world()
    await place(w.root, 'quick-ui', ctx => {
      quick.declare(ctx.shell)
      ctx.shell.putItem({ point: 'notes.quick', key: 'read' }, { render: diff, early: true })
      quick.put(ctx.shell, 'write', diff)
    })
    expect(quick.item(w.shell, 'read')).toMatchObject({ early: true })
    expect(quick.item(w.shell, 'write')?.['early']).toBeUndefined()
    expect(quick.item(w.shell, 'nobody')).toBeUndefined()
  })

  it('a drawing that throws falls back to the generic drawing, on this key only', async () => {
    const w = await world()
    await place(w.root, 'files-ui', ctx => {
      calls.put(ctx.shell, 'files.write', () => {
        throw new Error('no')
      })
      calls.put(ctx.shell, 'files.read', diff)
    })
    expect(w.draw('files.write')).toBe('generic:files.write:done')
    expect(w.draw('files.read')).toBe('diff:done')
  })

  it('tells where a drawing threw while that drawing stands there, and tells the ones who watch (UR-0331)', async () => {
    const w = await world()
    let told = 0
    w.shell.watchAdoptions(() => void (told += 1))
    const fell = () => w.shell.described().troubles.filter(trouble => trouble.given === FELL_BACK)
    let take: (() => unknown) | undefined
    await place(w.root, 'files-ui', ctx => {
      take = calls.put(ctx.shell, 'files.write', () => {
        throw new Error('no')
      })
    })
    told = 0
    expect(fell()).toEqual([])
    w.draw('files.write')
    w.draw('files.write')
    await settle()
    expect(fell()).toMatchObject([{ point: 'notes.tool-call', key: 'files.write' }])
    expect(told).toBe(1)
    await take?.()
    await settle()
    expect(fell()).toEqual([])
  })

  it('taken back, or with the module that put it unloaded, the key is drawn by the generic drawing again', async () => {
    const w = await world()
    let take: (() => unknown) | undefined
    await place(w.root, 'files-ui', ctx => {
      take = calls.put(ctx.shell, 'files.write', diff)
    })
    expect(w.draw('files.write')).toBe('diff:done')
    await take?.()
    await settle()
    expect(w.draw('files.write')).toBe('generic:files.write:done')
    const again = await place(
      w.root,
      'again',
      ctx => void calls.put(ctx.shell, 'files.write', diff),
    )
    expect(w.draw('files.write')).toBe('diff:done')
    await again.dispose()
    await settle()
    expect(w.draw('files.write')).toBe('generic:files.write:done')
  })

  it('two drawings on one key at one scope are a conflict: the generic drawing shows and the tree says so', async () => {
    const w = await world()
    await place(w.root, 'a', ctx => void calls.put(ctx.shell, 'files.write', diff))
    const second = await place(w.root, 'b', ctx => void calls.put(ctx.shell, 'files.write', diff))
    expect(w.draw('files.write')).toBe('generic:files.write:done')
    expect(text(tree(w.root.dynamis.registry(), deployment).root)).toMatch(
      /files\.write[\s\S]*conflict/u,
    )
    await second.dispose()
    await settle()
    expect(w.draw('files.write')).toBe('diff:done')
  })

  it('what a tenant put is over what holds for the whole deployment, and is not seen by another tenant', async () => {
    const w = await world()
    await place(w.root, 'files-ui', ctx => void calls.put(ctx.shell, 'files.write', diff))
    await place(
      w.root,
      'brand',
      ctx => void calls.put(ctx.shell, 'files.write', () => 'brand', alice),
    )
    expect(w.draw('files.write')).toBe('brand')
    w.shell.tenant = BOB
    expect(w.draw('files.write')).toBe('diff:done')
  })

  it('drawn again and again while the registry stays, a key is looked up in it once', async () => {
    const read = { placed: 0 }
    const seen = new WeakMap<Registry, Registry>()
    class Counting extends ReferenceShell {
      override registry(): Registry {
        const real = super.registry()
        const held = seen.get(real)
        if (held !== undefined) return held
        const counted = new Proxy(real, {
          get(target, key, receiver) {
            if (key === 'placed') read.placed += 1
            return Reflect.get(target, key, receiver) as unknown
          },
        })
        seen.set(real, counted)
        return counted
      }
    }
    const started = await startShellOf(Counting)
    started.shell.tenant = ALICE
    await place(started.root, 'notes-ui', ctx => calls.declare(ctx.shell))
    await place(started.root, 'files-ui', ctx => void calls.put(ctx.shell, 'files.write', diff))
    const draw = () =>
      calls.draw(started.shell, 'files.write', { name: 'w', state: 'done' }, () => 'generic')
    expect(draw()).toBe('diff:done')
    const once = read.placed
    for (let round = 0; round < 20; round += 1) expect(draw()).toBe('diff:done')
    expect(read.placed).toBe(once)
  })

  it('what a key was found to be is forgotten once the registry changes: the next drawing is what stands then', async () => {
    const w = await world()
    await place(w.root, 'files-ui', ctx => void calls.put(ctx.shell, 'files.write', diff))
    expect(w.draw('files.write')).toBe('diff:done')
    expect(w.draw('files.write')).toBe('diff:done')
    let take: (() => unknown) | undefined
    await place(w.root, 'brand', ctx => {
      take = calls.put(ctx.shell, 'files.write', () => 'brand', alice)
    })
    expect(w.draw('files.write')).toBe('brand')
    expect(w.draw('files.write')).toBe('brand')
    await take?.()
    await settle()
    expect(w.draw('files.write')).toBe('diff:done')
    w.shell.tenant = BOB
    expect(w.draw('files.write')).toBe('diff:done')
    const second = await place(w.root, 'b', ctx => void calls.put(ctx.shell, 'files.write', diff))
    expect(w.draw('files.write')).toBe('generic:files.write:done')
    await second.dispose()
    await settle()
    expect(w.draw('files.write')).toBe('diff:done')
  })

  it('what is put there that is not a function does not count', async () => {
    const w = await world()
    await place(
      w.root,
      'files-ui',
      ctx => void calls.put(ctx.shell, 'files.write', 'words' as never),
    )
    expect(w.draw('files.write')).toBe('generic:files.write:done')
  })

  it('the host frames what is put there, and the generic drawing stands alone', async () => {
    const w = await world()
    const framed = (name: string) =>
      calls.draw(
        w.shell,
        name,
        { name, state: 'done' },
        () => 'generic',
        drawn => `[${String(drawn)}]`,
      )
    await place(w.root, 'files-ui', ctx => {
      calls.put(ctx.shell, 'files.read', diff)
      calls.put(ctx.shell, 'files.write', () => {
        throw new Error('no')
      })
    })
    expect(framed('files.read')).toBe('[diff:done]')
    expect(framed('files.write')).toBe('generic')
    expect(framed('shell.run')).toBe('generic')
  })

  it('a point its host did not declare draws the generic drawing', async () => {
    const started = await startShellOf(ReferenceShell)
    await place(started.root, 'files-ui', ctx => void calls.put(ctx.shell, 'files.write', diff))
    expect(
      calls.draw(started.shell, 'files.write', { name: 'x', state: 'y' }, () => 'generic'),
    ).toBe('generic')
  })

  it('what is put on it is not an item of an attached place', async () => {
    const w = await world()
    let told = 0
    w.shell.subscribe('attached', () => {
      told += 1
    })
    await place(w.root, 'files-ui', ctx => void calls.put(ctx.shell, 'files.write', diff))
    expect(w.shell.items('attached')).toEqual([])
    expect(w.shell.conflicts('attached')).toEqual([])
    expect(told).toBe(0)
  })

  it('a point whose keys the server tells reads them from what the connection tells, and says so when it cannot', () => {
    const rows = defineRenderPoint<Call>({
      title: 'test',
      name: 'notes.entry',
      key: 'the name of the source',
      summary: 'How a row is drawn, by its source.',
      keysFrom: 'notification.sources',
    })
    const told = (keys: readonly string[] | undefined) => ({
      keys: (point: string) => (point === 'notification.sources' ? keys : ['another']),
    })
    expect(rows.keysFrom).toBe('notification.sources')
    expect(rows.keys(told(['calendar.events', 'owner.posts']))).toEqual({
      kind: 'told',
      keys: ['calendar.events', 'owner.posts'],
    })
    expect(rows.keys(told([]))).toEqual({ kind: 'told', keys: [] })
    expect(rows.keys(told(undefined))).toEqual({ kind: 'unavailable' })
    expect(rows.keys(undefined)).toEqual({ kind: 'unavailable' })
  })

  it('a point whose keys no server tells takes any key', () => {
    expect(calls.keysFrom).toBeNull()
    expect(calls.keys({ keys: () => ['a'] })).toEqual({ kind: 'any' })
    expect(calls.keys(undefined)).toEqual({ kind: 'any' })
  })

  it('declares a point of one item to a key, where the most specific stands', () => {
    expect(calls.contract).toMatchObject({
      name: 'notes.tool-call',
      tree: 'client',
      arity: 'keyed-one',
      resolve: 'most-specific',
      key: 'the name of the tool',
      item: { kind: 'pure', fields: { render: 'function' } },
    })
  })
})
