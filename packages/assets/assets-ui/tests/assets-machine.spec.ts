import { describe, expect, it } from 'vitest'
import {
  INITIAL_ASSETS,
  stepAssets,
  type AssetsEvent,
  type AssetsState,
  type Described,
} from '../src/model/assets-machine.ts'
import { snapshotOf } from '../src/model/governance.ts'
import type { State } from '../src/model/settings-machine.ts'

const ROW = {
  category: 'skill',
  name: 'review',
  version: 'sha256:00',
  selection: 'follow',
  enabled: true,
  holding: 'held-1',
  origin: 'customized',
  summary: null,
} as const
const DESCRIBED: Described = {
  item: ROW,
  revision: 2,
  content: { kind: 'data', body: { kind: 'null' } },
  standing: { kind: 'selected' },
  settings: false,
}

function run(state: AssetsState, ...events: AssetsEvent[]) {
  let current = state
  const effects = []
  for (const event of events) {
    const step = stepAssets(current, event)
    current = step.state
    effects.push(...step.effects)
  }
  return { state: current, effects }
}

function listed(items = [ROW]) {
  const reading = run(INITIAL_ASSETS, { kind: 'read-list' })
  return run(reading.state, {
    kind: 'list-answered',
    token: reading.state.issued,
    answer: { outcome: 'succeeded', body: { items, next: null, completeness: 'complete' } },
  }).state
}

const submitting = (state = listed(), operation = 'op-1') =>
  run(state, { kind: 'change', name: 'review', request: { kind: 'disable' }, operation })

describe('reading the list', () => {
  it('reads every page with the cursor of the last, and keeps the list shown while it reads again', () => {
    const first = run(INITIAL_ASSETS, { kind: 'read-list' })
    expect(first.effects).toEqual([{ kind: 'list', token: 1, after: null }])
    const paged = run(first.state, {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [ROW], next: 'review', completeness: 'complete' },
      },
    })
    expect(paged.effects).toEqual([{ kind: 'list', token: 1, after: 'review' }])
    const done = run(paged.state, {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [{ ...ROW, name: 'zeta' }], next: null, completeness: 'partial' },
      },
    })
    expect(done.state.list).toEqual({
      kind: 'read',
      items: [ROW, { ...ROW, name: 'zeta' }],
      partial: true,
    })
    const again = run(done.state, { kind: 'read-list' })
    expect(again.state.list).toMatchObject({
      kind: 'reading',
      shown: { items: [ROW, { ...ROW, name: 'zeta' }], partial: true },
    })
  })

  it('a first read shows nothing before it answers; a page marked partial keeps the whole list partial', () => {
    const first = run(INITIAL_ASSETS, { kind: 'read-list' })
    expect(first.state.list).toMatchObject({ kind: 'reading', shown: null })
    const partialFirst = run(first.state, {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [ROW], next: 'review', completeness: 'partial' },
      },
    })
    const done = run(partialFirst.state, {
      kind: 'list-answered',
      token: 1,
      answer: { outcome: 'succeeded', body: { items: [], next: null, completeness: 'complete' } },
    })
    expect(done.state.list).toEqual({ kind: 'read', items: [ROW], partial: true })
  })

  it('an answer to an older read counts for nothing', () => {
    const twice = run(INITIAL_ASSETS, { kind: 'read-list' }, { kind: 'read-list' })
    const stale = run(twice.state, {
      kind: 'list-answered',
      token: 1,
      answer: {
        outcome: 'succeeded',
        body: { items: [ROW], next: null, completeness: 'complete' },
      },
    })
    expect(stale.state).toBe(twice.state)
  })

  it('a refused read is failed with a sentence, never an empty list', () => {
    const reading = run(INITIAL_ASSETS, { kind: 'read-list' })
    const failed = run(reading.state, {
      kind: 'list-answered',
      token: 1,
      answer: { outcome: 'basis-unavailable' },
    })
    expect(failed.state.list).toEqual({
      kind: 'failed',
      notice: { kind: 'refused', text: '暂时读不到需要的信息，稍后再试。' },
    })
  })
})

describe('a detail', () => {
  it('opens by reading the asset, and a late answer to an earlier opening counts for nothing', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' }, { kind: 'open', name: 'review' })
    const late = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued - 1,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    })
    expect(late.state).toBe(opened.state)
    const read = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    })
    expect(read.state.details.get('review')).toEqual({ kind: 'read', asset: DESCRIBED })
  })

  it('an asset that is not there any more is absent', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const gone = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued,
      answer: { outcome: 'not-found', body: {} },
    })
    expect(gone.state.details.get('review')).toEqual({ kind: 'absent' })
  })

  it('a detail that cannot be read is failed with a sentence, not absent', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const failed = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued,
      answer: { outcome: 'basis-unavailable' },
    })
    expect(failed.state.details.get('review')).toMatchObject({ kind: 'failed' })
  })

  it('opening again while it reads keeps what was shown, under a new token', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const read = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    })
    const again = run(read.state, { kind: 'open', name: 'review' })
    const twice = run(again.state, { kind: 'open', name: 'review' })
    expect(twice.state.issued).toBeGreaterThan(again.state.issued)
    expect(twice.state.details.get('review')).toMatchObject({ kind: 'reading', shown: DESCRIBED })
  })
})

describe('the portrait of an open asset', () => {
  const PORTRAIT = {
    lead: null,
    standing: [{ kind: 'text', text: '2 个命令' }],
    sections: [],
  } as const
  const answered = (state: AssetsState, token: number, answer: unknown) =>
    run(state, { kind: 'portrait-answered', name: 'review', token, answer } as AssetsEvent)

  it('opening reads the detail and the portrait under one token', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const token = opened.state.issued
    expect(opened.effects).toEqual([
      { kind: 'describe', name: 'review', token },
      { kind: 'portrait', name: 'review', token },
    ])
    expect(opened.state.portraits.get('review')).toEqual({ kind: 'reading', token })
  })

  it('takes the answer to the current opening, drawn or null, and drops a late one', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' }, { kind: 'open', name: 'review' })
    const token = opened.state.issued
    expect(
      answered(opened.state, token - 1, { outcome: 'succeeded', body: { portrait: PORTRAIT } })
        .state,
    ).toBe(opened.state)
    expect(
      answered(opened.state, token, {
        outcome: 'succeeded',
        body: { portrait: PORTRAIT },
      }).state.portraits.get('review'),
    ).toEqual({ kind: 'read', portrait: PORTRAIT })
    expect(
      answered(opened.state, token, {
        outcome: 'succeeded',
        body: { portrait: null },
      }).state.portraits.get('review'),
    ).toEqual({ kind: 'read', portrait: null })
  })

  it('a portrait that cannot be read is failed with a sentence; an asset not there has none', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const token = opened.state.issued
    expect(
      answered(opened.state, token, { outcome: 'basis-unavailable' }).state.portraits.get('review'),
    ).toMatchObject({
      kind: 'failed',
      notice: { kind: 'refused' },
    })
    expect(
      answered(opened.state, token, { outcome: 'unavailable' }).state.portraits.get('review'),
    ).toMatchObject({
      kind: 'failed',
      notice: { kind: 'unavailable' },
    })
    expect(
      answered(opened.state, token, { outcome: 'not-found', body: {} }).state.portraits.get(
        'review',
      ),
    ).toEqual({ kind: 'read', portrait: null })
  })

  it('reading again keeps the portrait shown, and closing forgets it', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const read = answered(opened.state, opened.state.issued, {
      outcome: 'succeeded',
      body: { portrait: PORTRAIT },
    })
    const again = run(read.state, { kind: 'open', name: 'review' })
    expect(again.state.portraits.get('review')).toEqual({
      kind: 'reading',
      token: again.state.issued,
      shown: PORTRAIT,
    })
    expect(run(again.state, { kind: 'close', name: 'review' }).state.portraits.has('review')).toBe(
      false,
    )
  })

  it('a change elsewhere reads the portrait of an open asset again', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' })
    const detail = run(opened.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.state.issued,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    })
    const read = answered(detail.state, opened.state.issued, {
      outcome: 'succeeded',
      body: { portrait: PORTRAIT },
    })
    const changed = run(read.state, { kind: 'changed' })
    expect(changed.effects).toContainEqual({
      kind: 'portrait',
      name: 'review',
      token: changed.state.issued,
    })
  })
})

describe('the action slot of one asset', () => {
  it('none: a change is sent with its operation and the holding of the asset', () => {
    const sent = submitting()
    expect(sent.effects).toEqual([
      {
        kind: 'change',
        name: 'review',
        sent: { operation: 'op-1', holding: 'held-1', request: { kind: 'disable' } },
      },
    ])
  })

  it('an asset the page does not know is not changed', () => {
    expect(submitting(INITIAL_ASSETS).effects).toEqual([])
  })

  it('submitting: a second change is not sent', () => {
    const first = submitting()
    expect(submitting(first.state, 'op-2').effects).toEqual([])
  })

  it.each([
    ['succeeded', { outcome: 'succeeded', body: {} }, { kind: 'done' }, true],
    ['no-change', { outcome: 'no-change', body: {} }, { kind: 'done' }, true],
    [
      'not-writable official',
      { outcome: 'not-writable', body: { reason: 'official' } },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '这一份是官方的，不能禁用或移除。' },
      },
      false,
    ],
    [
      'not-writable removed',
      { outcome: 'not-writable', body: { reason: 'removed' } },
      { kind: 'refused', notice: { kind: 'refused', text: '这一份已经移除了。' } },
      false,
    ],
    [
      'not-found',
      { outcome: 'not-found', body: {} },
      { kind: 'refused', notice: { kind: 'refused', text: '这一份已经不在了。' } },
      true,
    ],
    [
      'conflict',
      { outcome: 'conflict', body: {} },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '这一份在别处改过了，没有改动。已重新读取。' },
      },
      true,
    ],
    [
      'denied',
      { outcome: 'denied' },
      { kind: 'refused', notice: { kind: 'refused', text: '没有权限，或登录已失效。' } },
      false,
    ],
    [
      'not sent',
      { outcome: 'unavailable' },
      { kind: 'refused', notice: { kind: 'unavailable', text: '没有发出去。' } },
      false,
    ],
  ] as const)(
    'submitting, answered %s: the slot records it, and reads again when it changed something',
    (_label, answer, action, reread) => {
      const sent = submitting()
      const answered = run(sent.state, {
        kind: 'change-answered',
        name: 'review',
        operation: 'op-1',
        answer: answer as never,
      })
      expect(answered.state.actions.get('review')).toEqual(action)
      expect(answered.effects.some(effect => effect.kind === 'list')).toBe(reread)
    },
  )

  it('submitting, answered for another operation: counts for nothing', () => {
    const sent = submitting()
    const stale = run(sent.state, {
      kind: 'change-answered',
      name: 'review',
      operation: 'op-0',
      answer: { outcome: 'succeeded', body: {} },
    })
    expect(stale.state).toBe(sent.state)
  })

  it.each([['unknown'], ['uncertain']] as const)(
    'answered %s: the slot is unknown, keeps the operation, and a recall asks with it',
    outcome => {
      const unknown = run(submitting().state, {
        kind: 'change-answered',
        name: 'review',
        operation: 'op-1',
        answer: { outcome } as never,
      })
      expect(unknown.state.actions.get('review')).toMatchObject({
        kind: 'unknown',
        confirming: false,
        notice: { kind: 'unknown', text: '结果不明：可能已经改了，也可能没有。先确认一次再决定。' },
      })
      expect(submitting(unknown.state, 'op-2').effects).toEqual([])
      const recall = run(unknown.state, { kind: 'confirm', name: 'review' })
      expect(recall.effects).toEqual([
        {
          kind: 'recall',
          name: 'review',
          sent: { operation: 'op-1', holding: 'held-1', request: { kind: 'disable' } },
        },
      ])
      expect(run(recall.state, { kind: 'confirm', name: 'review' }).effects).toEqual([])
    },
  )

  function recalling() {
    const unknown = run(submitting().state, {
      kind: 'change-answered',
      name: 'review',
      operation: 'op-1',
      answer: { outcome: 'unknown' },
    })
    return run(unknown.state, { kind: 'confirm', name: 'review' }).state
  }

  it.each([
    ['succeeded', { outcome: 'succeeded', body: {} }, { kind: 'done' }],
    [
      'not-committed',
      { outcome: 'not-committed', body: {} },
      { kind: 'refused', notice: { kind: 'unavailable', text: '上一次没有生效，可以再试一次。' } },
    ],
    ['basis-unavailable', { outcome: 'basis-unavailable' }, { kind: 'unknown', confirming: false }],
    ['not sent', { outcome: 'unavailable' }, { kind: 'unknown', confirming: false }],
    ['uncertain', { outcome: 'uncertain' }, { kind: 'unknown', confirming: false }],
    [
      'not-writable removed',
      { outcome: 'not-writable', body: { reason: 'removed' } },
      { kind: 'refused', notice: { kind: 'refused', text: '这一份已经移除了。' } },
    ],
    [
      'not-writable official',
      { outcome: 'not-writable', body: { reason: 'official' } },
      {
        kind: 'refused',
        notice: { kind: 'refused', text: '这一份是官方的，不能禁用或移除。' },
      },
    ],
  ] as const)('a recall answered %s', (_label, answer, action) => {
    const answered = run(recalling(), {
      kind: 'confirm-answered',
      name: 'review',
      operation: 'op-1',
      answer: answer as never,
    })
    expect(answered.state.actions.get('review')).toMatchObject(action)
  })

  it('a recall answered for another operation counts for nothing', () => {
    const state = recalling()
    expect(
      run(state, {
        kind: 'confirm-answered',
        name: 'review',
        operation: 'op-0',
        answer: { outcome: 'succeeded', body: {} },
      }).state,
    ).toBe(state)
  })
})

describe('the creation slot inside the assets of one category', () => {
  const request = { kind: 'data', name: 'notes', body: { kind: 'null' } } as const
  const created = { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } }

  it('a creation that succeeds reads the list again; one answered for another operation changes nothing', () => {
    const sent = run(listed(), { kind: 'create', operation: 'c-1', request })
    expect(sent.effects).toEqual([{ kind: 'create', operation: 'c-1', request }])
    const stale = run(sent.state, {
      kind: 'create-answered',
      operation: 'c-0',
      answer: created as never,
    })
    expect(stale.state).toBe(sent.state)
    const done = run(sent.state, {
      kind: 'create-answered',
      operation: 'c-1',
      answer: created as never,
    })
    expect(done.state.creating).toEqual({ kind: 'done', name: 'notes' })
    expect(done.effects).toEqual([{ kind: 'list', token: done.state.issued, after: null }])
  })

  it('a recall of an unknown creation asks with it and reads nothing yet', () => {
    const sent = run(listed(), { kind: 'create', operation: 'c-1', request })
    const unknown = run(sent.state, {
      kind: 'create-answered',
      operation: 'c-1',
      answer: { outcome: 'unknown' } as never,
    })
    const recall = run(unknown.state, { kind: 'confirm-create' })
    expect(recall.effects).toEqual([{ kind: 'recall-create', operation: 'c-1', request }])
  })
})

describe('a change elsewhere', () => {
  it('reads the list again and every open detail', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' }).state
    const read = run(opened, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.issued,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    }).state
    const changed = run(read, { kind: 'changed' })
    expect(changed.effects.map(effect => effect.kind)).toEqual(['list', 'describe', 'portrait'])
  })

  it('a run of changes while the list and a detail are being read costs one more read of each', () => {
    const opened = run(listed(), { kind: 'open', name: 'review' }).state
    const first = run(opened, { kind: 'changed' })
    expect(first.effects.map(effect => effect.kind)).toEqual(['list'])
    const more = run(first.state, { kind: 'changed' }, { kind: 'changed' })
    expect(more.effects).toEqual([])
    const listToken = first.state.list.kind === 'reading' ? first.state.list.token : -1
    const detailAnswered = run(more.state, {
      kind: 'detail-answered',
      name: 'review',
      token: opened.issued,
      answer: { outcome: 'succeeded', body: DESCRIBED },
    })
    expect(detailAnswered.effects.map(effect => effect.kind)).toEqual(['describe', 'portrait'])
    expect(detailAnswered.state.details.get('review')).toMatchObject({
      kind: 'reading',
      shown: DESCRIBED,
    })
    const listAnswered = run(detailAnswered.state, {
      kind: 'list-answered',
      token: listToken,
      answer: {
        outcome: 'succeeded',
        body: { items: [ROW], next: null, completeness: 'complete' },
      },
    })
    expect(listAnswered.effects.map(effect => effect.kind)).toEqual(['list'])
  })
})

describe('the list while a creation is read back', () => {
  const SETTINGS: State = { list: { kind: 'read', rows: [], partial: false }, issued: 0 }
  const assetsIn = (state: AssetsState) => {
    const snapshot = snapshotOf(SETTINGS, 'skill', state)
    return snapshot.kind === 'read' ? snapshot.assets : snapshot
  }

  it('never says it is empty while the asset just made is being read back; the read that lands says what it found', () => {
    const empty = listed([])
    expect(assetsIn(empty)).toEqual({ kind: 'read', entries: [], partial: false })
    const sent = run(empty, {
      kind: 'create',
      operation: 'op-1',
      request: { kind: 'data', name: 'review', body: { kind: 'null' } },
    })
    const made = run(sent.state, {
      kind: 'create-answered',
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
    })
    expect(made.state.list.kind).toBe('reading')
    expect(assetsIn(made.state)).toEqual({ kind: 'reading' })
    const dismissed = run(made.state, { kind: 'dismiss-create' })
    expect(assetsIn(dismissed.state)).toEqual({ kind: 'reading' })
    const landed = run(dismissed.state, {
      kind: 'list-answered',
      token: dismissed.state.issued,
      answer: {
        outcome: 'succeeded',
        body: { items: [ROW], next: null, completeness: 'complete' },
      },
    })
    const shown = assetsIn(landed.state)
    expect(shown.kind === 'read' && shown.entries.map(entry => entry.row.name)).toEqual(['review'])
    const gone = run(landed.state, { kind: 'changed' })
    const after = run(gone.state, {
      kind: 'list-answered',
      token: gone.state.issued,
      answer: { outcome: 'succeeded', body: { items: [], next: null, completeness: 'complete' } },
    })
    expect(assetsIn(after.state)).toEqual({ kind: 'read', entries: [], partial: false })
  })

  it('a creation with steps left to do stays done with its steps until it is finished', () => {
    const sent = run(listed([]), {
      kind: 'create',
      operation: 'op-1',
      request: { kind: 'data', name: 'review', body: { kind: 'null' }, steps: true },
    })
    const made = run(sent.state, {
      kind: 'create-answered',
      operation: 'op-1',
      answer: { outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } },
    })
    expect(made.state.creating).toEqual({ kind: 'done', name: 'review', steps: true })
    expect(run(made.state, { kind: 'finish-create' }).state.creating).toEqual({
      kind: 'done',
      name: 'review',
    })
    expect(run(listed([]), { kind: 'finish-create' }).state.creating).toEqual({ kind: 'none' })
  })
})
