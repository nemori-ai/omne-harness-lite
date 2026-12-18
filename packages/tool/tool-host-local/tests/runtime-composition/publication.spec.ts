import { expect, it } from 'vitest'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import { accepted, fixture, unbox } from './fixture.ts'

it('publishes a real handle and iterator return releases a pending observation', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  try {
    const reference = accepted(await world.api.invoke(world.invocation('observe')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const selection = unbox(await world.api.instances.current(world.streamQuery(reference)))
    if (selection.current === null) throw new Error('No published stream')
    const iterator = world.api.observation
      .observe({
        access: world.streamQuery(reference).access,
        ref: selection.current.ref,
        signal: new AbortController().signal,
      })
      [Symbol.asyncIterator]()
    expect((await iterator.next()).value).toMatchObject({ kind: 'snapshot' })
    const waiting = iterator.next()
    await iterator.return?.()
    expect(await waiting).toMatchObject({ done: true })
    expect(world.signals.get('{"value":"observe"}')?.aborted).toBe(false)
  } finally {
    finish('cleanup')
    await world.close()
  }
})

it('directory replacement changes the stream without restarting the original author', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  let established: AsyncIterator<unknown> | undefined
  let unread: AsyncIterator<unknown> | undefined
  try {
    const reference = accepted(await world.api.invoke(world.invocation('directory')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const before = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (before === null) throw new Error('Missing route')
    const observation = {
      access: world.streamQuery(reference).access,
      ref: before.ref,
      signal: new AbortController().signal,
    }
    established = world.api.observation.observe(observation)[Symbol.asyncIterator]()
    unread = world.api.observation.observe(observation)[Symbol.asyncIterator]()
    expect((await established.next()).value).toMatchObject({ kind: 'snapshot' })
    await world.directory.dispose()
    expect(await world.api.instances.current(world.streamQuery(reference))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(unbox(await world.api.queries.lookup(world.query(reference))).kind).toBe('found')
    await world.root.plugin(world.plugins.instances)
    await expect
      .poll(async () => {
        const selection = await world.api.instances.current(world.streamQuery(reference))
        return (
          'ok' in selection &&
          selection.ok.current !== null &&
          selection.ok.current.ref !== before.ref
        )
      })
      .toBe(true)
    expect(world.launches()).toBe(1)
    expect(world.signals.get('{"value":"directory"}')?.aborted).toBe(false)
    expect(unbox(await world.api.queries.lookup(world.query(reference)))).toMatchObject({
      kind: 'found',
      state: { phase: 'running' },
    })
    expect(await established.next()).toEqual({
      done: false,
      value: { kind: 'ended', reason: 'producer-ended', value: { reason: 'stale-instance' } },
    })
    expect(await established.next()).toEqual({ done: true, value: undefined })
    expect((await unread.next()).value).toEqual({ kind: 'ended', reason: 'stale-stream' })
    const stale = world.api.observation
      .observe({
        access: world.streamQuery(reference).access,
        ref: before.ref,
        signal: new AbortController().signal,
      })
      [Symbol.asyncIterator]()
    expect((await stale.next()).value).toMatchObject({ kind: 'ended', reason: 'stale-stream' })
  } finally {
    await established?.return?.()
    await unread?.return?.()
    finish('cleanup')
    await world.close()
  }
})

it('a completed producer keeps its closed reason when its publication fiber is disposed', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  let observer: AsyncIterator<unknown> | undefined
  try {
    const reference = accepted(await world.api.invoke(world.invocation('producer-close')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (current === null) throw new Error('Missing route')
    observer = world.api.observation
      .observe({
        access: world.streamQuery(reference).access,
        ref: current.ref,
        signal: new AbortController().signal,
      })
      [Symbol.asyncIterator]()
    expect((await observer.next()).value).toMatchObject({ kind: 'snapshot' })
    finish('completed')
    expect((await world.settled(reference)).terminal).toEqual({ kind: 'completed' })
    await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
    expect(await observer.next()).toEqual({
      done: false,
      value: { kind: 'ended', reason: 'producer-ended', value: { reason: 'closed' } },
    })
  } finally {
    await observer?.return?.()
    finish('cleanup')
    await world.close()
  }
})

it('revocation takes precedence over a held stale-instance end after directory replacement', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  let observer: AsyncIterator<unknown> | undefined
  try {
    const reference = accepted(await world.api.invoke(world.invocation('revoked-publication')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (current === null) throw new Error('Missing route')
    observer = world.api.observation
      .observe({
        access: world.streamQuery(reference).access,
        ref: current.ref,
        signal: new AbortController().signal,
      })
      [Symbol.asyncIterator]()
    expect((await observer.next()).value).toMatchObject({ kind: 'snapshot' })
    await world.directory.dispose()
    await world.root.plugin(world.plugins.instances)
    await expect
      .poll(async () => {
        const selected = unbox(await world.api.instances.current(world.streamQuery(reference)))
        return selected.current !== null && selected.current.ref !== current.ref
      })
      .toBe(true)
    world.revoke()
    expect((await observer.next()).value).toEqual({ kind: 'ended', reason: 'denied' })
    expect(world.signals.get('{"value":"revoked-publication"}')?.aborted).toBe(false)
  } finally {
    await observer?.return?.()
    finish('cleanup')
    await world.close()
  }
})

it('publishes process blocks only after the original fact reaches the ledger', async () => {
  let finish: (value: string) => void = () => {}
  let emit: () => Promise<void> = async () => {}
  const world = await fixture(
    (_value, _environment, context) =>
      new Promise(resolve => {
        finish = resolve
        emit = async () => {
          unbox(
            await context.emit({
              kind: 'append-text',
              index: 'output',
              text: 'confirmed output',
              close: true,
            }),
          )
        }
      }),
  )
  try {
    const reference = accepted(await world.api.invoke(world.invocation('process')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (current === null) throw new Error('Missing stream')
    const iterator = world.api.observation
      .observe({
        access: world.streamQuery(reference).access,
        ref: current.ref,
        signal: AbortSignal.timeout(1500),
      })
      [Symbol.asyncIterator]()
    expect((await iterator.next()).value).toMatchObject({ kind: 'snapshot' })
    await emit()
    let observed = false
    for (let attempt = 0; attempt < 8 && !observed; attempt += 1) {
      const next = await iterator.next()
      if (next.done || next.value.kind === 'ended' || next.value.kind === 'gap') break
      const blocks =
        next.value.kind === 'snapshot' ? next.value.value.process : next.value.value.blocks
      observed = blocks.some(
        block => block.content.kind === 'text' && block.content.text === 'confirmed output',
      )
    }
    expect(observed).toBe(true)
    await iterator.return?.()
  } finally {
    finish('cleanup')
    await world.close()
  }
})

it('the published source rejects a foreign tenant even without the ordinary facade', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  try {
    const reference = accepted(await world.api.invoke(world.invocation('source-tenant')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    const parts = unbox(resolveToolInvocationRef(reference, world.tenantA))
    const route = unbox(
      await world.root.toolInstanceHost.directory.connect({
        principal: 'alice',
        tenant: world.tenantA,
        call: parts.call,
      }),
    )
    if (route.kind !== 'live' || current === null) throw new Error('Missing real publication')
    const iterator = route.handle.observation
      .observe({
        ref: current.ref,
        access: { principal: 'bob', tenant: world.tenantB },
        signal: new AbortController().signal,
      })
      [Symbol.asyncIterator]()
    expect((await iterator.next()).value).toEqual({ kind: 'ended', reason: 'denied' })
  } finally {
    finish('cleanup')
    await world.close()
  }
})

it('an old registration release cannot remove the route of a later token', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  try {
    const reference = accepted(await world.api.invoke(world.invocation('publication-token')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const parts = unbox(resolveToolInvocationRef(reference, world.tenantA))
    const access = { principal: 'alice', tenant: world.tenantA, call: parts.call }
    const recovery = unbox(await world.root.toolCommands.loadRecovery(access))
    const route = unbox(await world.root.toolInstanceHost.directory.connect(access))
    if (route.kind !== 'live' || recovery.execution === null)
      throw new Error('Missing original execution')
    const publication = unbox(
      await world.root.toolInstanceHost.publish(
        { ...recovery.execution, tenant: access.tenant },
        route.handle,
      ),
    )
    const first = unbox(
      await world.root.toolInstances.register({
        publication: [publication.execution, route.handle],
        authority: recovery.state.source,
      }),
    )
    expect(await first.release()).toEqual({ removed: true })
    const second = unbox(
      await world.root.toolInstances.register({
        publication: [publication.execution, route.handle],
        authority: recovery.state.source,
      }),
    )
    expect(second.receipt.registration).not.toBe(first.receipt.registration)
    expect(await first.release()).toEqual({ removed: false })
    expect(unbox(await world.root.toolInstances.connect(access)).kind).toBe('live')
  } finally {
    finish('cleanup')
    await world.close()
  }
})

// observersPerCall is a held limit: an admitted observation takes one, and gives it back when it returns, aborts or ends.
it('takes an observer for each subscription up to the limit, ends one more with capacity, and takes one again after a return and after an abort', async () => {
  let finish: (value: string) => void = () => {}
  const world = await fixture(
    () =>
      new Promise(resolve => {
        finish = resolve
      }),
  )
  const opened: AsyncIterator<unknown>[] = []
  try {
    const reference = accepted(await world.api.invoke(world.invocation('observers')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (current === null) throw new Error('Missing stream')
    const observe = (signal = new AbortController().signal) => {
      const iterator = world.api.observation
        .observe({ access: world.streamQuery(reference).access, ref: current.ref, signal })
        [Symbol.asyncIterator]()
      opened.push(iterator)
      return iterator
    }
    const first = async (iterator: AsyncIterator<unknown>) => (await iterator.next()).value
    const full = { kind: 'ended', reason: 'capacity' }
    const aborting = new AbortController()
    // The fixture gives a call four observers.
    const held = [observe(), observe(aborting.signal), observe(), observe()]
    for (const iterator of held) expect(await first(iterator)).toMatchObject({ kind: 'snapshot' })
    expect(await first(observe())).toEqual(full)
    // The one refused took nothing: it is still full, and one return makes room for exactly one.
    expect(await first(observe())).toEqual(full)
    await held[0]?.return?.()
    expect(await first(observe())).toMatchObject({ kind: 'snapshot' })
    expect(await first(observe())).toEqual(full)
    aborting.abort()
    expect(await first(held[1]!)).toEqual({ kind: 'ended', reason: 'observer-closed' })
    expect(await first(observe())).toMatchObject({ kind: 'snapshot' })
    expect(await first(observe())).toEqual(full)
  } finally {
    for (const iterator of opened) await iterator.return?.()
    finish('cleanup')
    await world.close()
  }
})

// observerQueueFrames is a held limit: frames an observer has not read wait in its queue, and the queue goes with the observation.
it('ends an observation that leaves more frames unread than its queue holds with a gap, and the observer it held is free for another', async () => {
  let finish: (value: string) => void = () => {}
  let emit: (index: number) => Promise<void> = async () => {}
  const world = await fixture(
    (_value, _environment, context) =>
      new Promise(resolve => {
        finish = resolve
        emit = async index => {
          unbox(
            await context.emit({
              kind: 'append-text',
              index: `line-${String(index)}`,
              text: `line ${String(index)}`,
              close: true,
            }),
          )
        }
      }),
  )
  const opened: AsyncIterator<unknown>[] = []
  try {
    const reference = accepted(await world.api.invoke(world.invocation('queue')))
    await expect
      .poll(
        async () => unbox(await world.api.instances.current(world.streamQuery(reference))).current,
      )
      .not.toBeNull()
    const current = unbox(await world.api.instances.current(world.streamQuery(reference))).current
    if (current === null) throw new Error('Missing stream')
    const observe = () => {
      const iterator = world.api.observation
        .observe({
          access: world.streamQuery(reference).access,
          ref: current.ref,
          signal: new AbortController().signal,
        })
        [Symbol.asyncIterator]()
      opened.push(iterator)
      return iterator
    }
    type Seen = { kind: string; reason?: string }
    const slow = observe()
    expect((await slow.next()).value).toMatchObject({ kind: 'snapshot' })
    type Snapshot = {
      kind: string
      value: { process: readonly { content: { kind: string; text?: string } }[] }
    }
    const published = async (text: string) => {
      const probe = observe()
      const frame = (await probe.next()).value as Snapshot
      await probe.return?.()
      return (
        frame.kind === 'snapshot' &&
        frame.value.process.some(
          block => block.content.kind === 'text' && block.content.text === text,
        )
      )
    }
    // The fixture gives an observation a queue of eight frames. Twelve are published one by one, and the slow one reads none.
    for (let index = 0; index < 12; index += 1) {
      await emit(index)
      await expect.poll(() => published(`line ${String(index)}`)).toBe(true)
    }
    const seen: Seen[] = []
    for (let read = 0; read < 16; read += 1) {
      const next = await slow.next()
      if (next.done) break
      seen.push(next.value as Seen)
    }
    expect(seen.at(-1)).toMatchObject({ kind: 'gap', reason: 'buffer' })
    expect(seen.filter(frame => frame.kind === 'gap')).toHaveLength(1)
    // The gap ended that observation and gave its observer back: a new one is taken and reads the whole state.
    const again = observe()
    const snapshot = (await again.next()).value as Snapshot
    expect(snapshot.kind).toBe('snapshot')
    expect(
      snapshot.value.process.some(
        block => block.content.kind === 'text' && block.content.text === 'line 11',
      ),
    ).toBe(true)
  } finally {
    for (const iterator of opened) await iterator.return?.()
    finish('cleanup')
    await world.close()
  }
})
