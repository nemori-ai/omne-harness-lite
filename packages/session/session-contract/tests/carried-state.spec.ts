import { describe, expect, it } from 'vitest'
import type { SessionCreation, TodoItemId } from '@omne-harness/session-contract'
import {
  assistantMessage,
  creation,
  evidence,
  memoryAccess,
  operationId,
  ordinaryInput,
  sessionId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { CARRIED_TODO_BYTES, carriedFrom } from '../src/carried.ts'
import { savedLoopOfRun } from '../src/loop-selection.ts'
import { spokenTitle } from '../src/title.ts'
import { begin, continuation, createOf, handOff, taskOf, world, type Scene } from './line-scene.ts'

const todo = async (s: Scene, text: string): Promise<TodoItemId> => {
  const input = { ...s.base, operation: operationId(`add-${text}`), text }
  return succeeded(await s.commit({ kind: 'addTodo', input }), text).item.id
}
const change = async (s: Scene, name: string, declaration: object) =>
  succeeded(
    await s.commit({
      kind: 'change',
      input: {
        ...s.base,
        operation: operationId(name),
        declaration: { ...declaration, authorization: evidence('login') } as never,
      },
    }),
    name,
  )

async function handedOn(before: (s: Scene) => Promise<unknown>, made = creation()) {
  const w = world()
  const s = await begin(w.first, made)
  await before(s)
  succeeded(await handOff(s), 'handoff')
  const origin = await s.read()
  const next = w.at(taskOf(origin).successor)
  succeeded(await createOf(next, continuation(origin)), 'create')
  return { w, s, next, origin, successor: await next.read() }
}

describe('what goes along with the work of a session', () => {
  it('its pending to-dos move, the same items in the same order; the completed and the removed stay', async () => {
    let ids: readonly TodoItemId[] = []
    const { origin, successor } = await handedOn(async s => {
      const [a, b, c, d] = [
        await todo(s, 'a'),
        await todo(s, 'b'),
        await todo(s, 'c'),
        await todo(s, 'd'),
      ]
      ids = [a, d]
      const base = (name: string, item: TodoItemId) => ({
        ...s.base,
        operation: operationId(name),
        item,
      })
      succeeded(await s.commit({ kind: 'markTodoComplete', input: base('done', b) }), 'done')
      succeeded(await s.commit({ kind: 'removeTodo', input: base('gone', c) }), 'gone')
    })
    expect(successor.todos?.map(({ id, text, status }) => [id, text, status])).toEqual([
      [ids[0], 'a', 'pending'],
      [ids[1], 'd', 'pending'],
    ])
    expect(origin.todos?.map(({ text, status }) => [text, status])).toEqual([
      ['b', 'completed'],
      ['c', 'removed'],
    ])
    expect(successor.creation.todosLeft).toBeUndefined()
  })

  it('a to-do that came along is completed there, and goes along again', async () => {
    const { w, next, successor } = await handedOn(async s => {
      await todo(s, 'a')
      await todo(s, 'b')
    })
    const [a] = successor.todos ?? []
    if (a === undefined) throw new Error('expected a to-do')
    const input = { ...next.base, operation: operationId('done'), item: a.id }
    succeeded(await next.commit({ kind: 'markTodoComplete', input }), 'done')
    succeeded(await w.send(next.base.session, 'person', 'go on'), 'go on')
    await next.start()
    succeeded(await handOff(next), 'handoff')
    expect(taskOf(await next.read()).carried?.todos?.map(item => item.text)).toEqual(['b'])
  })

  it('the oldest to-dos that fit go along, and the successor knows how many stayed and where', async () => {
    const text = '字'.repeat(1_300)
    const added = Math.ceil(CARRIED_TODO_BYTES / Buffer.byteLength(text)) + 3
    const { s, origin, successor } = await handedOn(async scene => {
      for (let at = 0; at < added; at += 1) await todo(scene, `${String(at)} ${text}`)
    })
    const came = successor.todos?.length ?? 0
    expect(came).toBeGreaterThan(0)
    expect(successor.todos?.[0]?.text.startsWith('0 ')).toBe(true)
    const left = origin.todos?.filter(item => item.status === 'pending') ?? []
    expect(left.length).toBe(added - came)
    expect(left[0]?.text.startsWith(`${String(came)} `)).toBe(true)
    expect(successor.creation.todosLeft).toEqual([{ session: s.base.session, count: added - came }])
    expect(carriedFrom(successor)?.todosLeft).toEqual(successor.creation.todosLeft)
  })

  it('the title a person gave goes along, else the one it was created with, else the first words', async () => {
    const named = { kind: 'title', value: '人起的名字' }
    const titled = creation({ title: '建的时候给的' })
    const given = await handedOn(s => change(s, 'name', named), titled)
    expect(given.successor.creation.title).toBe('人起的名字')
    const cleared = await handedOn(async s => {
      await change(s, 'name', named)
      await change(s, 'clear', { kind: 'title', value: null })
    }, titled)
    expect(cleared.successor.creation.title).toBe('建的时候给的')
    const spoken = await handedOn(async () => undefined)
    expect(spoken.successor.creation.title).toBe('input first')
  })

  it('the pin goes along while it holds, and again from the session it came to', async () => {
    const pin = (value: boolean) => ({ kind: 'pinned', value })
    const pinned = await handedOn(s => change(s, 'pin', pin(true)))
    expect(pinned.successor.creation.pinned).toBe(true)
    expect(carriedFrom(pinned.successor)?.pinned).toBe(true)
    await change(pinned.next, 'unpin', pin(false))
    expect(carriedFrom(await pinned.next.read())?.pinned).toBeUndefined()
    const never = await handedOn(async () => undefined)
    expect(never.successor.creation.pinned).toBeUndefined()
  })

  it('the loop its Run was started on goes along, not one selected since', async () => {
    const live = { kind: 'loop', name: 'live' }
    const review = { name: 'review', basis: evidence('review') }
    const made = await handedOn(s => change(s, 'call', live), creation({ initialLoop: review }))
    expect(made.successor.creation.initialLoop).toEqual(review)
    const none = await handedOn(s => change(s, 'call', live))
    expect(none.successor.creation.initialLoop).toBeUndefined()
    const atRest = { ...made.origin, run: { kind: 'none' } as const }
    expect(savedLoopOfRun(atRest)).toEqual({ name: 'live', basis: evidence('login') })
    const cleared = { kind: 'loop', name: null, authorization: evidence('clear') } as never
    expect(savedLoopOfRun({ ...atRest, changes: [cleared] })).toBeUndefined()
  })

  it('the sessions dispatched for the work go along: an archive of the origin leaves them, one of the head reaches them', async () => {
    const child = sessionId('child-1')
    let kid: Scene | undefined
    const { s, next, origin, successor } = await handedOn(async scene => {
      const relation = {
        kind: 'child',
        parent: scene.base.session,
        basis: evidence('dispatch'),
      } as const
      kid = scene.peer(child, memoryAccess('tester', child))
      succeeded(await createOf(kid, creation({ relation, attendance: 'unattended' })), 'child')
    })
    expect(origin.children ?? []).toEqual([])
    expect(successor.broughtChildren).toEqual([{ session: child, parent: s.base.session }])
    expect(carriedFrom(successor)?.children).toEqual(successor.broughtChildren)
    const reached = async (scene: Scene) => {
      await scene.control('archive')
      const { tasks } = await scene.read()
      return tasks.flatMap(task => (task.kind === 'cascade' ? [task] : []))
    }
    expect(await reached(s)).toEqual([])
    const [task, ...more] = await reached(next)
    expect([task?.child, more]).toEqual([child, []])
    const intent = { kind: 'control', value: task!.intent } as const
    succeeded(
      await kid!.commit({
        kind: 'control',
        input: { ...kid!.base, operation: task!.childOperation, intent: intent.value },
      }),
      'the child follows',
    )
    expect((await kid!.read()).lifecycle).toBe('archived')
  })

  it('nothing goes along from a session that has nothing', async () => {
    const w = world()
    await w.first.create()
    expect(carriedFrom(await w.first.read())).toBeUndefined()
  })
})

describe('the title the words of a message give', () => {
  it('is of its first text a person sees; other blocks and empty texts give none', () => {
    const said = ordinaryInput('x', '  发布前 的检查 ').message
    expect(spokenTitle(said)).toBe('发布前 的检查')
    const hidden = { toHuman: false, toModel: true }
    const [block] = assistantMessage('unseen').blocks
    const unseen = { ...block, visibility: hidden } as never
    expect(spokenTitle({ blocks: [unseen, ...said.blocks] as never })).toBe('发布前 的检查')
    expect(spokenTitle({ blocks: [unseen] })).toBeNull()
    expect(spokenTitle(ordinaryInput('y', '  ').message)).toBeNull()
  })
})

describe('a creation that names a line', () => {
  const refusedFor = async (more: (made: SessionCreation) => Partial<SessionCreation>) => {
    const w = world()
    const s = await begin(w.first)
    succeeded(await handOff(s), 'handoff')
    const origin = await s.read()
    const made = continuation(origin)
    return createOf(w.at(taskOf(origin).successor), { ...made, ...more(made) })
  }
  const invalid = (field: string) => ({ failure: { kind: 'invalid', field: `creation.${field}` } })

  it('is taken only for a continuity handoff: a session a dispatch hands work to never has one', async () => {
    expect(await refusedFor(() => ({ purpose: 'dispatch' }))).toMatchObject(invalid('line'))
    expect(await refusedFor(() => ({ relation: { kind: 'main' } }))).toMatchObject(invalid('line'))
  })

  it('is taken only for the line of a session it comes from', async () => {
    expect(await refusedFor(() => ({ line: 'elsewhere' as never }))).toMatchObject(invalid('line'))
  })

  it('is what lets anything else come along', async () => {
    const w = world()
    const basis = evidence('dispatch')
    const relation = { kind: 'handoff', origin: w.first.base.session, basis } as const
    await w.first.create()
    const plain = creation({ purpose: 'dispatch', relation })
    const s = w.at('session-2')
    for (const [field, more] of [
      ['pinned', { pinned: true }],
      ['todos', { todos: [] }],
      ['todosLeft', { todosLeft: [] }],
    ] as const)
      expect(await createOf(s, { ...plain, ...more })).toMatchObject(invalid(field))
    succeeded(await createOf(s, plain), 'create')
    const made = await s.read()
    expect(made).not.toHaveProperty('line')
    expect(made).not.toHaveProperty('todos')
  })

  it('brings each to-do once, with its identity and its text', async () => {
    const item = { id: `todo_${'a'.repeat(64)}` as TodoItemId, text: 'x' }
    for (const todos of [
      [item, item],
      [{ ...item, id: 'todo_x' as TodoItemId }],
      [{ ...item, text: ' ' }],
    ])
      expect(await refusedFor(() => ({ todos }))).toMatchObject(invalid('todos'))
  })
})
