import { judgePart } from '@omne-harness/message'
import { expect, it } from 'vitest'
import type { MaterializationReceipt } from '@omne-harness/model-contract'
import type { ModelCommands, TransportFact } from '@omne-harness/model-contract/provider'
import { eventually, runtimeFixture } from './runtime-fixture.ts'
import { fixture, instance, op, proof, unbox } from './memory-fixture.ts'

type Commands = ModelCommands<ReturnType<typeof fixture>['principal']>
const POLICY = { marginMs: 120_000, spareMs: 15_000, most: 19 }
const WISH = { until: '2026-10-19T02:00:00Z' }
const WIRE: MaterializationReceipt['wire'] = {
  prefix: {
    blocks: 4,
    whole: 'b'.repeat(64),
    tools: { blocks: 2, digest: 'a'.repeat(64) },
    system: { blocks: 2, digest: 'a'.repeat(64) },
    marks: [{ at: 4, digest: 'b'.repeat(64), lifetime: '3600' }],
    bytes: '4000',
  },
  relation: { kind: 'first', why: 'declared' },
}

const said = (id: string): TransportFact[] => {
  const part = judgePart({
    kind: 'text',
    id,
    text: 'said',
    visibility: { toHuman: true, toModel: true },
  })
  if ('rejected' in part || part.ok.kind !== 'text') throw new Error('invalid text block')
  return [
    { kind: 'block-open', index: '0', content: 'text', mode: 'append' },
    { kind: 'block-delta', index: '0', delta: 'said' },
    { kind: 'block-seal', index: '0', block: part.ok },
    { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
  ]
}

/** One keep-alive of a call whose result was taken over, with the wish let go just before the `at`-th command the product gives while it makes it. */
type Other = 'let-go' | 're-aim' | 'take-over'

async function raced(at: number | null, other: Other = 'let-go') {
  const seen: string[] = []
  let armed = false
  let letGo: (() => Promise<unknown>) | null = null
  const f = runtimeFixture({ keepAlive: POLICY }, commands => {
    const wrapped = Object.entries(commands).map(([name, given]) => {
      if (typeof given !== 'function') return [name, given]
      const run = given as (...args: unknown[]) => unknown
      return [
        name,
        async (...args: unknown[]) => {
          if (armed) {
            const race = seen.length === at ? letGo : null
            seen.push(name)
            await race?.()
          }
          return run(...args)
        },
      ]
    })
    const others: Record<Other, () => Promise<unknown>> = {
      'let-go': () => commands.releaseWarmth({ ...f.admit, operation: op('let-go') }),
      're-aim': () =>
        commands.keepWarm({ ...f.admit, operation: op('re-aim'), until: '2026-10-19T03:00:00Z' }),
      'take-over': () =>
        commands.claim({
          ...f.admit,
          operation: op('claim-other'),
          instance: instance('other'),
          continuity: proof(f.admit.call),
        }),
    }
    letGo = others[other]
    return Object.fromEntries(wrapped) as Commands
  })
  try {
    f.setWire(WIRE)
    unbox(await f.provider.runtime.calls.admit({ ...f.admit, warmth: WISH }))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push(said('first'))
    await eventually(() => f.results.has(f.admit.call))
    const { state } = unbox(await f.dependencies.commands.loadRecovery(f.admit))
    if (state.phase !== 'settled') throw new Error('the call did not settle')
    const result = state.settlement.version
    const completion = proof(`${f.admit.call}/${result}`, 'consumer')
    const evidence = { kind: 'processed' as const, completion }
    unbox(
      await f.dependencies.commands.handoff({ ...f.admit, operation: op('ack'), result, evidence }),
    )
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    const stream = f.channel(f.admit.call)
    stream.push(said('kept'))
    const before = stream.starts
    armed = true
    // A wish let go before the keep-alive began leaves nothing to wake for: that drive finds the call cleaned.
    await f.drive()
    armed = false
    // What went out is what the transport started, whatever the records came to say of it.
    const went = stream.starts - before
    const { commands } = f.dependencies
    const made = unbox(await commands.dispatches(f.admit))
    const kept = made.filter(record => record.keepAlive === true)
    // The wish is gone by now in every walk that raced; the one that did not lets it go here.
    await commands.releaseWarmth({ ...f.admit, operation: op('let-go-after') })
    const found = unbox(await commands.recall({ ...f.admit, admission: f.admit.operation }))
    if (found.kind !== 'found' || found.state.custody.kind === 'producer')
      throw new Error('the call is not there, or was not taken over')
    if (found.state.custody.cleanup === 'released') return { seen, kept, went, cleanup: 'released' }
    // What still holds the material is asked once more, as the host does when it comes back to the call.
    const claim = { operation: op('claim-after'), instance: instance('after') }
    const next = unbox(
      await commands.claim({ ...f.admit, ...claim, continuity: proof(f.admit.call) }),
    )
    const cleaned = unbox(await commands.advanceCleanup({ ...next, operation: op('clean') }))
    return { seen, kept, went, cleanup: cleaned.kind === 'producer' ? 'producer' : cleaned.cleanup }
  } finally {
    await f.provider.quiesce()
  }
}

/** Every place a write of another party can fall while one keep-alive is made, and what each walk left. */
async function walked(other: Other): Promise<readonly string[]> {
  const plain = await raced(null)
  expect(plain.kept.map(record => record.terminal?.kind ?? null)).toEqual(['completed'])
  expect(plain.seen.length).toBeGreaterThan(8)
  const walks: string[] = []
  for (let at = 0; at < plain.seen.length; at += 1) {
    const walk = await raced(at, other)
    const unended = walk.kept.filter(record => record.terminal === null).length
    const lost =
      walk.went - walk.kept.filter(record => record.terminal?.kind === 'completed').length
    walks.push(
      `${String(at)} ${plain.seen[at] ?? '?'}: ${String(unended)} unended, ${String(lost)} sent and lost, cleanup ${walk.cleanup}`,
    )
  }
  return walks
}

const WHOLE = ': 0 unended, 0 sent and lost, cleanup released'

it('ends every keep-alive it began and lets the material go after it, wherever the wish is let go while it is made', async () => {
  expect((await walked('let-go')).filter(walk => !walk.endsWith(WHOLE))).toEqual([])
}, 120_000)

it('loses no keep-alive it sent to a wish aimed anew while it is made', async () => {
  expect((await walked('re-aim')).filter(walk => !walk.endsWith(WHOLE))).toEqual([])
}, 120_000)

it('leaves no keep-alive unended and no material held when another execution takes the call while it is made', async () => {
  const walks = await walked('take-over')
  expect(
    walks.filter(walk => !/: 0 unended, [01] sent and lost, cleanup released$/u.test(walk)),
  ).toEqual([])
}, 120_000)

/** One keep-alive whose writes are refused `times` times before they go through; `denied` is no reason to try again. */
async function outdated(times: number, how: 'conflict' | 'denied' = 'conflict') {
  let left = times
  let writes = 0
  const kept = new Set<string>()
  const f = runtimeFixture({ keepAlive: POLICY }, commands => ({
    ...commands,
    prepareDispatch: async input => {
      if (input.keepAlive === true) kept.add(String(input.dispatch))
      return commands.prepareDispatch(input)
    },
    preserve: async input => {
      if (!kept.has(String(input.dispatch))) return commands.preserve(input)
      writes += 1
      if (left <= 0) return commands.preserve(input)
      left -= 1
      if (how === 'denied') return { failure: { kind: 'denied' as const, action: 'preserve' } }
      const recovery = await commands.loadRecovery(f.admit)
      if (!('ok' in recovery)) return recovery
      const revision = recovery.ok.state.revision
      return { failure: { kind: 'conflict' as const, operation: input.operation, revision } }
    },
  }))
  try {
    f.setWire(WIRE)
    unbox(await f.provider.runtime.calls.admit({ ...f.admit, warmth: WISH }))
    await f.start(f.admit.call)
    f.channel(f.admit.call).push(said('first'))
    await eventually(() => f.results.has(f.admit.call))
    f.controls.clock.advanceTo('2026-10-19T00:59:00Z')
    f.channel(f.admit.call).push(said('kept'))
    unbox(await f.drive())
    const made = unbox(await f.provider.runtime.calls.dispatches(f.admit))
    return { kept: made.filter(record => record.keepAlive === true), writes }
  } finally {
    await f.provider.quiesce()
  }
}

it('writes the answer of a keep-alive again when another write outdated it, within a bound', async () => {
  // The write goes through on the next try: the keep-alive ends, and its answer was written twice.
  const twice = await outdated(1)
  expect(twice.kept.map(record => record.terminal?.kind ?? null)).toEqual(['completed'])
  expect(twice.writes).toBeGreaterThanOrEqual(2)
  // Outdated every time: it gives up inside the bound instead of writing for ever, and is ended as lost.
  const forever = await outdated(50)
  expect(forever.kept.map(record => record.terminal?.kind ?? null)).toEqual(['failed'])
  expect(forever.writes).toBeLessThanOrEqual(8)
  expect(forever.writes).toBeGreaterThan(1)
  // A refusal that is not «another write got there first» is no reason to try again: it stops at the first.
  const refused = await outdated(50, 'denied')
  expect(refused.kept.map(record => record.terminal?.kind ?? null)).toEqual(['failed'])
  expect(refused.writes).toBe(1)
}, 60_000)
