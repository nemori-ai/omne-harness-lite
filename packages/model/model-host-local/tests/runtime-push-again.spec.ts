import type { ModelFailure, ModelOperationId } from '@omne-harness/model-contract'
import { afterEach, expect, it, vi } from 'vitest'
import { LIMITS, quiet, scriptedReceiver, TWO_PAGES, until, world } from './support/push-world.ts'

const DRIFT_MS = 200
const UNREADABLE = 'could not be frozen (recovery)'
const STALLED = 'could not be frozen (read-stalled)'
const UNREAD = 'could not be frozen (read)'

afterEach(() => {
  vi.useRealTimers()
})

async function started(input: Parameters<typeof world>[0] = {}) {
  const w = world(input)
  await w.services()
  const fiber = w.load()
  await fiber
  const scripted = scriptedReceiver()
  await w.register(scripted.receiver)
  return { w, scripted, fiber }
}

function unbox<T>(reply: { ok: T } | { failure: unknown }): T {
  if ('ok' in reply) return reply.ok
  throw new Error(JSON.stringify(reply.failure))
}

const seen = (w: ReturnType<typeof world>, text: string) =>
  w.warnings.filter(warning => warning.includes(text)).length

it.each(['confirmed', 'unknown'] as const)(
  'cleans an independently acknowledged result while no push receiver is registered (%s)',
  async response => {
    const w = world({ share: 1 })
    await w.services()
    const fiber = w.load()
    await fiber
    try {
      await w.admit('polled')
      await until(
        () => w.record('polled')?.result !== null && w.record('polled')?.result !== undefined,
        'the settled result awaiting a push receiver',
      )
      expect(await w.tryAdmit('next')).toMatchObject({ failure: { dependency: 'model-capacity' } })
      if (response === 'unknown') w.hooks.handoff = () => 'lost'
      const acknowledged = await w.acknowledgeDirectly('polled')
      if (response === 'confirmed') unbox(acknowledged)
      else expect(acknowledged).toMatchObject({ failure: { kind: 'commit-unknown' } })
      await until(
        () => w.record('polled')?.cleanup === 'released',
        'cleanup after direct acknowledgement',
      )
      expect(await w.tryAdmit('next')).toHaveProperty('ok')
    } finally {
      await fiber.dispose()
    }
  },
)

it('pushes a settled result once its recovery can be read again, and gives the share back', async () => {
  const { w, scripted } = await started({ share: 1 })
  const load = { readable: false }
  w.hooks.loadRecovery = settled => (settled && !load.readable ? 'fail' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('first')
  await until(() => seen(w, UNREADABLE) === 1, 'the unreadable recovery')
  expect(scripted.pushes).toHaveLength(0)
  expect(await w.tryAdmit('second')).toMatchObject({
    failure: { kind: 'unavailable', dependency: 'model-capacity' },
  })
  load.readable = true
  await vi.advanceTimersByTimeAsync(1000)
  await until(() => w.record('first')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(scripted.pushes).toHaveLength(1)
  expect(await w.tryAdmit('second')).toMatchObject({ ok: { recovered: false } })
})

it('ends a call whose prepare throws every time, tells its consumer, and gives the share back', async () => {
  const { w, scripted } = await started({ share: 1 })
  let sends = 0
  w.hooks.acquire = () => {
    sends += 1
    throw new RangeError('what the person wrote')
  }
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  for (const pause of [1000, 5000]) await vi.advanceTimersByTimeAsync(pause)
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(sends).toBe(3)
  expect(scripted.pushes).toHaveLength(1)
  expect(scripted.pushes[0]).toMatchObject({ settlement: { termination: { kind: 'failed' } } })
  const said = w.warnings.filter(text => text.includes('drive ended with'))
  expect(said).toHaveLength(2)
  for (const line of said)
    expect(line).toMatch(/transport-prepare-threw: RangeError at .+ \(call mcall_one\)$/u)
  expect(JSON.stringify([w.warnings, scripted.pushes])).not.toContain('what the person wrote')
  w.hooks.acquire = () => {}
  expect(await w.tryAdmit('second')).toMatchObject({ ok: { recovered: false } })
})

it('wakes a call that stays unreadable again after 1 s, 5 s and 30 s', async () => {
  const { w, scripted } = await started()
  const load = { readable: false }
  w.hooks.loadRecovery = settled => (settled && !load.readable ? 'fail' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREADABLE) === 1, 'the unreadable recovery')
  for (const pause of [1000, 5000, 30000, 30000]) {
    const before = seen(w, UNREADABLE)
    await vi.advanceTimersByTimeAsync(pause - DRIFT_MS)
    expect(seen(w, UNREADABLE)).toBe(before)
    await vi.advanceTimersByTimeAsync(DRIFT_MS)
    await until(() => seen(w, UNREADABLE) === before + 1, 'the next wakeup')
  }
  load.readable = true
  await vi.advanceTimersByTimeAsync(30000)
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(scripted.pushes).toHaveLength(1)
  const wakeups = seen(w, UNREADABLE)
  await vi.advanceTimersByTimeAsync(120000)
  expect(seen(w, UNREADABLE)).toBe(wakeups)
})

it.each([
  ['in time', 0],
  ['with 1.5 s of the store between its two pages', 1],
] as const)(
  'pushes a result read %s exactly once, whole, and gives the share back',
  async (_, slow) => {
    const { w, scripted } = await started({ share: 1, answer: TWO_PAGES })
    w.hooks.acquireRead = () => (seen(w, STALLED) < slow ? 'stall' : 'pass')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await w.admit('first')
    await until(
      () => seen(w, STALLED) === slow && (slow > 0 || w.record('first')?.cleanup === 'released'),
      'the first read of the result',
    )
    await vi.advanceTimersByTimeAsync(120000)
    await quiet()
    expect(seen(w, STALLED)).toBe(slow)
    expect(scripted.pushes).toHaveLength(1)
    expect(scripted.pushes[0]).toMatchObject({
      parts: [{ value: 'x'.repeat(5000) }, { value: 'tail' }],
    })
    expect(await w.custody('first')).toMatchObject({ kind: 'acknowledged', cleanup: 'released' })
    expect(await w.tryAdmit('second')).toMatchObject({ ok: { recovered: false } })
  },
)

it('reads a result whose every read stalls again after 1 s, 5 s and 30 s, until one does not', async () => {
  const { w, scripted } = await started({ answer: TWO_PAGES })
  const store = { slow: true }
  w.hooks.acquireRead = () => (store.slow ? 'stall' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, STALLED) === 1, 'the stalled read')
  for (const pause of [1000, 5000, 30000, 30000]) {
    const before = seen(w, STALLED)
    await vi.advanceTimersByTimeAsync(pause - DRIFT_MS)
    expect(seen(w, STALLED)).toBe(before)
    await vi.advanceTimersByTimeAsync(DRIFT_MS)
    await until(() => seen(w, STALLED) === before + 1, 'the next read')
  }
  store.slow = false
  await vi.advanceTimersByTimeAsync(30000)
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  expect(scripted.pushes).toHaveLength(1)
})

it.each([
  ['acquireRead', 'unavailable'],
  ['acquireRead', 'commit-unknown'],
  ['nextRead', 'unavailable'],
] as const)(
  'takes up the same read again after %s answered %s twice, and pushes once',
  async (failing, kind) => {
    const { w, scripted } = await started({ answer: TWO_PAGES })
    const reads: ModelOperationId[] = []
    w.hooks.reply = (command, operation): ModelFailure | null => {
      if (operation !== undefined) reads.push(operation)
      if (command !== failing || seen(w, UNREAD) === 2) return null
      return kind === 'commit-unknown' && operation !== undefined
        ? { kind, operation }
        : { kind: 'unavailable', dependency: 'records', diagnostic: 'synthetic' }
    }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await w.admit('one')
    await until(() => seen(w, UNREAD) === 1, 'the failed read')
    await vi.advanceTimersByTimeAsync(120000)
    await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
    expect(reads).toHaveLength(3)
    expect(new Set(reads).size).toBe(1)
    expect(scripted.pushes).toHaveLength(1)
    expect(scripted.pushes[0]).toMatchObject({
      parts: [{ value: 'x'.repeat(5000) }, { value: 'tail' }],
    })
  },
)

const RELEASE_READ_IDLE_MS = 37_000

it('takes up the same read, still open, at the first wakeup after a page the store could not give', async () => {
  const { w, scripted } = await started({ answer: TWO_PAGES, readIdleMs: RELEASE_READ_IDLE_MS })
  w.hooks.reply = (command): ModelFailure | null =>
    command === 'nextRead' && seen(w, UNREAD) === 0
      ? { kind: 'unavailable', dependency: 'records', diagnostic: 'synthetic' }
      : null
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREAD) === 1, 'the page that was not given')
  await vi.advanceTimersByTimeAsync(1000)
  await until(
    () => seen(w, STALLED) > 0 || w.record('one')?.cleanup === 'released',
    'the next wakeup',
  )
  expect(seen(w, STALLED)).toBe(0)
  expect(scripted.pushes).toHaveLength(1)
  expect(scripted.pushes[0]).toMatchObject({
    parts: [{ value: 'x'.repeat(5000) }, { value: 'tail' }],
  })
})

it('a read nobody closes holds the material of an acknowledged result, not the share, and only until it is idle: the next cleanup lets it go', async () => {
  const w = world({ share: 1, answer: TWO_PAGES, readIdleMs: RELEASE_READ_IDLE_MS })
  await w.services()
  const fiber = w.load()
  await fiber
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('left')
  await until(() => (w.record('left')?.result ?? null) !== null, 'the settled result')
  unbox(await w.leaveReadOpen('left'))
  unbox(await w.acknowledgeDirectly('left'))
  await vi.advanceTimersByTimeAsync(RELEASE_READ_IDLE_MS - 1000)
  await quiet()
  expect(await w.custody('left')).toMatchObject({ cleanup: 'blocked', diagnostic: 'active-read' })
  expect(await w.tryAdmit('next')).toHaveProperty('ok')
  await vi.advanceTimersByTimeAsync(31_000)
  await until(() => w.record('left')?.cleanup === 'released', 'the cleanup past the bound')
  expect(await w.custody('left')).toMatchObject({ cleanup: 'released' })
  await fiber.dispose()
})

it.each([
  ['dispatches', 'could not be frozen (dispatches)'],
  ['acquireRead', UNREAD],
  ['nextRead', UNREAD],
] as const)(
  'does not wake again a settled call whose %s is refused, and answers lost',
  async (refused, warning) => {
    const evidence = { owner: 'lock', record: 'state-lock', revision: '1', digest: 'one' }
    const { w, scripted } = await started({ answer: TWO_PAGES, lostContact: () => evidence })
    let asked = 0
    w.hooks.reply = command => {
      if (command !== refused) return null
      asked += 1
      return { kind: 'denied', action: 'content' }
    }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await w.admit('one')
    await until(() => seen(w, warning) === 1, 'the refusal')
    await quiet()
    const before = asked
    await vi.advanceTimersByTimeAsync(120000)
    await quiet()
    expect(asked).toBe(before)
    expect(seen(w, warning)).toBe(1)
    expect(scripted.pushes).toHaveLength(0)
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence })
  },
)

it('answers settled, not lost, for a call that waits for its next wakeup', async () => {
  const { w } = await started({ lostContact: () => null })
  w.hooks.loadRecovery = settled => (settled ? 'fail' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREADABLE) === 1, 'the unreadable recovery')
  await quiet()
  expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
})

it('does not wake again a call whose recovery is refused', async () => {
  const { w, scripted } = await started()
  w.hooks.loadRecovery = settled => (settled ? 'deny' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREADABLE) === 1, 'the refused recovery')
  await vi.advanceTimersByTimeAsync(120000)
  expect(seen(w, UNREADABLE)).toBe(1)
  expect(scripted.pushes).toHaveLength(0)
})

it('does not wake again a settled call whose trusted input is refused', async () => {
  const { w } = await started()
  let asked = 0
  w.hooks.resolve = () => (++asked === 1 ? 'pass' : 'refuse')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => asked === 2, 'the push of the settled call')
  await vi.advanceTimersByTimeAsync(120000)
  expect(asked).toBe(2)
  expect(w.record('one')).toBeUndefined()
})

it('does not wake again a call that has not settled', async () => {
  const w = world()
  await w.services()
  await w.load()
  w.hooks.resolve = () => 'refuse'
  await w.admit('one')
  await quiet()
  let read = 0
  w.hooks.resolve = () => 'pass'
  w.hooks.loadRecovery = settled => {
    expect(settled).toBe(false)
    read += 1
    return 'pass'
  }
  w.ledger.write(w.owedRecord('one'))
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.register(scriptedReceiver().receiver)
  await until(() => read === 1, 'the push of the open call')
  await vi.advanceTimersByTimeAsync(120000)
  expect(read).toBe(1)
})

it.each(['unavailable', 'backpressured'] as const)(
  'pushes a result again, once per wakeup, after its receiver answered %s',
  async refusal => {
    const { w, scripted } = await started()
    scripted.state.next = [refusal, refusal]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await w.admit('one')
    await until(() => w.record('one')?.result?.standing.status === 'waiting', 'the waiting result')
    await vi.advanceTimersByTimeAsync(1000 - DRIFT_MS)
    expect(scripted.pushes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(DRIFT_MS)
    await until(() => scripted.pushes.length === 2, 'the second push')
    await vi.advanceTimersByTimeAsync(5000 - DRIFT_MS)
    expect(scripted.pushes).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(DRIFT_MS)
    await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
    expect(scripted.pushes).toHaveLength(3)
    expect(scripted.pushes[2]).toEqual(scripted.pushes[0])
  },
)

it.each(['foreign-key', 'unknown'] as const)(
  'keeps pushing, with the same key and payload, a result whose every answer is %s',
  async answer => {
    const { w, scripted } = await started()
    scripted.state.next = Array.from({ length: 20 }, () => answer)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await w.admit('one')
    await until(() => w.record('one')?.result?.standing.status === 'unknown', 'the unknown outcome')
    await vi.advanceTimersByTimeAsync(120000)
    expect(scripted.pushes.length).toBeGreaterThan(1 + LIMITS.maxRedeliveries)
    for (const delivery of scripted.pushes) expect(delivery).toEqual(scripted.pushes[0])
    expect(await w.custody('one')).toEqual({ kind: 'producer' })
  },
)

it('acknowledges in the same life once the consumer evidence is back', async () => {
  const { w, scripted } = await started({ share: 1, custodyEvidence: 'unavailable' })
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('first')
  await until(() => w.handoffs.length === 1, 'the ACK attempt after saved')
  await quiet()
  expect(await w.custody('first')).toEqual({ kind: 'producer' })
  w.evidence.mode = 'verified'
  await vi.advanceTimersByTimeAsync(1000)
  await until(() => w.record('first')?.cleanup === 'released', 'the ACK and cleanup')
  expect(w.handoffs).toHaveLength(2)
  expect(w.handoffs[1]).toEqual(w.handoffs[0])
  expect(scripted.pushes).toHaveLength(1)
  expect(await w.tryAdmit('second')).toMatchObject({ ok: { recovered: false } })
})

it('finishes in the same life a cleanup that failed, without a second ACK', async () => {
  const { w, scripted } = await started()
  w.hooks.advanceCleanup = () => 'fail'
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, 'cleanup stays pending') === 1, 'the failed cleanup')
  expect(w.record('one')).toMatchObject({ acknowledgement: 'acknowledged', cleanup: 'pending' })
  w.hooks.advanceCleanup = () => 'pass'
  await vi.advanceTimersByTimeAsync(1000)
  await until(() => w.record('one')?.cleanup === 'released', 'the cleanup')
  expect(w.handoffs).toHaveLength(1)
  expect(scripted.pushes).toHaveLength(1)
})

it('starts the pauses of a call over after a wakeup that left nothing', async () => {
  const { w, scripted } = await started()
  w.hooks.loadRecovery = settled => (settled && seen(w, UNREADABLE) < 2 ? 'fail' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREADABLE) === 1, 'the unreadable recovery')
  await vi.advanceTimersByTimeAsync(1000)
  await until(() => seen(w, UNREADABLE) === 2, 'the second unreadable recovery')
  await vi.advanceTimersByTimeAsync(5000)
  await until(() => w.record('one')?.cleanup === 'released', 'the push, ACK and cleanup')
  scripted.state.refuseAccounts = true
  expect(await w.late('one', '2')).toMatchObject({ ok: { recovered: false } })
  await until(() => scripted.pushes.length === 2, 'the refused account')
  scripted.state.refuseAccounts = false
  await vi.advanceTimersByTimeAsync(1000)
  await until(
    () => w.record('one')?.accounts.every(held => held.standing.status === 'saved') === true,
    'the account saved after the first pause',
  )
  expect(scripted.pushes).toHaveLength(3)
})

it('stops waiting for the next wakeup when the plugin is unloaded', async () => {
  const { w, fiber } = await started()
  w.hooks.loadRecovery = settled => (settled ? 'fail' : 'pass')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  await w.admit('one')
  await until(() => seen(w, UNREADABLE) === 1, 'the unreadable recovery')
  await fiber.dispose()
  await vi.advanceTimersByTimeAsync(120000)
  expect(seen(w, UNREADABLE)).toBe(1)
})
