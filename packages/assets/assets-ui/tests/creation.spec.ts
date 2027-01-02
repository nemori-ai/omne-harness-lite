import { describe, expect, it } from 'vitest'
import {
  NOT_CREATING,
  stepCreation,
  type CreateRequest,
  type Creating,
  type CreationEvent,
} from '../src/model/creation.ts'

const DATA: CreateRequest = { kind: 'data', name: 'notes', body: { kind: 'null' } }
const DIRECTORY: CreateRequest = {
  kind: 'directory',
  name: 'review',
  manifest: [{ path: 'SKILL.md', bytes: 9 }],
}
const nothingListed = () => false

function run(creating: Creating, ...events: CreationEvent[]) {
  let current = creating
  const effects = []
  let reread = false
  for (const event of events) {
    const step = stepCreation(current, event, nothingListed)
    current = step.creating
    effects.push(...step.effects)
    reread ||= step.reread
  }
  return { creating: current, effects, reread }
}

const sending = (request: CreateRequest = DATA) =>
  run(NOT_CREATING, { kind: 'create', operation: 'op-1', request }).creating

const unknown = () =>
  run(sending(), { kind: 'create-answered', operation: 'op-1', answer: { outcome: 'unknown' } })
    .creating

describe('the creation slot', () => {
  it('idle: a creation goes out under its operation', () => {
    expect(run(NOT_CREATING, { kind: 'create', operation: 'op-1', request: DIRECTORY })).toEqual({
      creating: {
        kind: 'sending',
        operation: 'op-1',
        request: DIRECTORY,
        received: 0,
        existed: false,
      },
      effects: [{ kind: 'create', operation: 'op-1', request: DIRECTORY }],
      reread: false,
    })
  })

  it('sending: a second creation is not sent; progress of its own operation is recorded, another is not', () => {
    const state = sending(DIRECTORY)
    expect(run(state, { kind: 'create', operation: 'op-2', request: DATA }).effects).toEqual([])
    expect(
      run(state, { kind: 'create-progress', operation: 'op-1', received: 5 }).creating,
    ).toMatchObject({ received: 5 })
    expect(run(state, { kind: 'create-progress', operation: 'op-0', received: 5 }).creating).toBe(
      state,
    )
  })

  it.each([
    [
      'succeeded, new',
      { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
      { kind: 'done', name: 'notes' },
      true,
    ],
    [
      'succeeded, the same content',
      { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: false } },
      { kind: 'done', name: 'notes' },
      true,
    ],
    [
      'succeeded, and not to be used yet',
      {
        outcome: 'succeeded',
        body: { version: 'v', holding: 'h', changed: true, note: '调用权限没登记上。' },
      },
      {
        kind: 'done',
        name: 'notes',
        notice: { kind: 'refused', text: 'notes 已经建好。调用权限没登记上。' },
      },
      true,
    ],
    [
      'invalid, with what is missing',
      { outcome: 'invalid', body: { reason: 'body-invalid', missing: ['url', 'name'] } },
      {
        kind: 'refused',
        notice: {
          kind: 'refused',
          text: '服务端没有收下这一份，也没有说是哪一处不合。缺：url、name。',
          detail: 'body-invalid',
        },
      },
      false,
    ],
    [
      'invalid, a code it knows',
      { outcome: 'invalid', body: { reason: 'invalid-input' } },
      { kind: 'refused', notice: { kind: 'refused', text: '正文不合这一类的规定，没有新建。' } },
      false,
    ],
    [
      'an outcome it does not know',
      { outcome: 'surprised', body: {} },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '服务端没有收下这一份。', detail: 'surprised' },
      },
      false,
    ],
    [
      'conflict',
      { outcome: 'conflict', body: {} },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '同名的这一份正在别处改，没有新建。已重新读取。' },
      },
      true,
    ],
    [
      'an expired upload',
      { outcome: 'not-found', body: {} },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '这次上传已经过期或不在了，没有新建。请重新提交。' },
      },
      false,
    ],
    [
      'too many uploads',
      { outcome: 'limited', body: {} },
      { kind: 'refused', notice: { kind: 'refused', text: '同时在传的太多，稍后再试。' } },
      false,
    ],
    [
      'an upload that does not move',
      { outcome: 'stalled' },
      { kind: 'refused', notice: { kind: 'refused', text: '上传停住了，没有新建。请重新提交。' } },
      false,
    ],
    [
      'not sent',
      { outcome: 'unavailable' },
      { kind: 'refused', notice: { kind: 'unavailable', text: '没有发出去。' } },
      false,
    ],
  ] as const)('sending, answered %s', (_label, answer, creating, reread) => {
    const step = run(sending(), {
      kind: 'create-answered',
      operation: 'op-1',
      answer: answer as never,
    })
    expect(step.creating).toEqual(creating)
    expect(step.reread).toBe(reread)
  })

  const succeeded = {
    kind: 'create-answered',
    operation: 'op-1',
    answer: { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
  } as const
  const listedNotes = (name: string) => name === 'notes'

  it('a creation whose name was listed when it was sent is done, with nothing to say', () => {
    const sent = stepCreation(
      NOT_CREATING,
      { kind: 'create', operation: 'op-1', request: DATA },
      listedNotes,
    ).creating
    expect(stepCreation(sent, succeeded, nothingListed).creating).toEqual({
      kind: 'done',
      name: 'notes',
    })
  })

  it('a name that is listed only by the time the answer comes is done the same way', () => {
    expect(stepCreation(sending(), succeeded, listedNotes).creating).toEqual({
      kind: 'done',
      name: 'notes',
    })
  })

  it('an answer for another operation counts for nothing', () => {
    const state = sending()
    expect(
      run(state, { kind: 'create-answered', operation: 'op-0', answer: { outcome: 'unknown' } })
        .creating,
    ).toBe(state)
  })

  it.each([['unknown'], ['uncertain']] as const)(
    'answered %s: unknown, keeping the operation; a recall asks with the same request, once',
    outcome => {
      const state = run(sending(), {
        kind: 'create-answered',
        operation: 'op-1',
        answer: { outcome } as never,
      }).creating
      expect(state).toMatchObject({ kind: 'unknown', operation: 'op-1', confirming: false })
      expect(run(state, { kind: 'create', operation: 'op-2', request: DATA }).effects).toEqual([])
      const recall = run(state, { kind: 'confirm-create' })
      expect(recall.effects).toEqual([{ kind: 'recall-create', operation: 'op-1', request: DATA }])
      expect(run(recall.creating, { kind: 'confirm-create' }).effects).toEqual([])
    },
  )

  it.each([
    [
      'the original outcome',
      { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
      { kind: 'done', name: 'notes' },
    ],
    [
      'not committed',
      { outcome: 'not-committed', body: {} },
      { kind: 'refused', notice: { kind: 'unavailable', text: '上一次没有生效，可以再试一次。' } },
    ],
    ['still not known', { outcome: 'basis-unavailable' }, { kind: 'unknown', confirming: false }],
  ] as const)('a recall answered with %s', (_label, answer, creating) => {
    const recalling = run(unknown(), { kind: 'confirm-create' }).creating
    expect(
      run(recalling, {
        kind: 'confirm-create-answered',
        operation: 'op-1',
        answer: answer as never,
      }).creating,
    ).toMatchObject(creating)
  })

  it('a recall answer for another operation counts for nothing', () => {
    const recalling = run(unknown(), { kind: 'confirm-create' }).creating
    expect(
      run(recalling, {
        kind: 'confirm-create-answered',
        operation: 'op-0',
        answer: { outcome: 'not-committed', body: {} },
      }).creating,
    ).toBe(recalling)
  })

  it('done or refused: the next creation goes out', () => {
    const done = run(sending(), {
      kind: 'create-answered',
      operation: 'op-1',
      answer: { outcome: 'conflict', body: {} },
    }).creating
    expect(run(done, { kind: 'create', operation: 'op-2', request: DATA }).effects).toHaveLength(1)
  })

  it('settled: leaving the form drops its line; a creation still going is not dropped', () => {
    const done = run(sending(), {
      kind: 'create-answered',
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
    }).creating
    expect(done.kind).toBe('done')
    expect(run(done, { kind: 'dismiss-create' }).creating).toBe(NOT_CREATING)
    const going = sending()
    expect(run(going, { kind: 'dismiss-create' }).creating).toBe(going)
    expect(run(unknown(), { kind: 'dismiss-create' }).creating.kind).toBe('unknown')
  })
})
