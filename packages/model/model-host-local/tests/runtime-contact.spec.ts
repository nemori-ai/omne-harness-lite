import type { DurableEvidence } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { LIMITS, quiet, scriptedReceiver, until, world } from './support/push-world.ts'

const judged: string[] = []
function lock(instance: string): DurableEvidence {
  judged.push(instance)
  return { owner: 'test-lock', record: 'state-lock', revision: '1', digest: `instance:${instance}` }
}

async function started(input: Parameters<typeof world>[0] = { lostContact: lock }) {
  const w = world(input)
  await w.services()
  await w.load()
  return w
}

function unbox<T>(reply: { ok: T } | { failure: unknown }): T {
  if ('ok' in reply) return reply.ok
  throw new Error(JSON.stringify(reply.failure))
}

describe('the contact answer of the local host', () => {
  it('holds a call as soon as its admission returns', async () => {
    const w = await started()
    const gate = Promise.withResolvers<'pass'>()
    w.hooks.resolve = () => gate.promise
    await w.admit('one')
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'holding' })
    gate.resolve('pass')
  })

  it.each(['unknown', 'foreign-key'] as const)(
    'answers settled for a settled call whose push waits to try again after %s answers',
    async answer => {
      const w = await started()
      const scripted = scriptedReceiver()
      scripted.state.next = Array.from({ length: 20 }, () => answer)
      await w.register(scripted.receiver)
      await w.admit('one')
      await until(
        () => w.record('one')?.result?.standing.status === 'unknown',
        'the unknown outcome',
      )
      await quiet()
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
    },
  )

  it('holds a woken call that waits for a free drive', async () => {
    const w = await started()
    const gate = Promise.withResolvers<'pass'>()
    w.hooks.resolve = () => gate.promise
    for (const name of ['one', 'two', 'three', 'four', 'five']) await w.admit(name)
    expect(unbox(await w.contact('five'))).toEqual({ kind: 'holding' })
    gate.resolve('pass')
  })

  it('holds a call whose drive failed and that waits for its next wake', async () => {
    const w = await started()
    w.hooks.loadRecovery = () => 'fail'
    await w.admit('one')
    await until(
      () => w.warnings.some(text => text.includes('drive ended with unavailable')),
      'the failed drive',
    )
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'holding' })
    w.hooks.loadRecovery = () => 'pass'
  })

  it('holds a call that waits for the instant of its next dispatch', async () => {
    const w = await started()
    w.hooks.resolve = () => 'refuse'
    await w.admit('one')
    await until(
      () => w.warnings.some(text => text.includes('no trusted input')),
      'the refused drive',
    )
    await quiet()
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })

    const later = new Date(Date.now() + 60_000).toISOString()
    expect(unbox(await w.wakeNotBefore('one', later))).toEqual({ queued: true })
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'holding' })
  })

  it('does not hold a call whose drive stopped with nothing to wake it again', async () => {
    const w = await started()
    w.hooks.resolve = () => 'refuse'
    await w.admit('one')
    await until(
      () => w.warnings.some(text => text.includes('no trusted input')),
      'the refused drive',
    )
    await quiet()
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
  })

  it('answers unknown for a call it does not hold when the host has no judge', async () => {
    const w = await started({})
    w.hooks.resolve = () => 'refuse'
    await w.admit('one')
    await until(
      () => w.warnings.some(text => text.includes('no trusted input')),
      'the refused drive',
    )
    await quiet()
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'unknown' })
  })

  it('answers lost with the judge evidence for a call admitted behind the host, named by the call', async () => {
    const w = await started()
    unbox(await w.admitBehind('one'))
    judged.length = 0
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
    expect(judged[0]).toBe('mcall_one')
    expect(unbox(await w.contact('two'))).toEqual({ kind: 'not-accepted' })
  })

  it('answers settled for a settled call whose result waits for its receiver', async () => {
    const w = await started()
    await w.admit('one')
    await until(() => w.record('one')?.result?.standing.status === 'waiting', 'the waiting result')
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
  })

  it('answers settled for a settled call whose push runs before it wrote its record', async () => {
    const w = await started()
    const gate = Promise.withResolvers<'pass'>()
    let resolved = 0
    w.hooks.resolve = () => (++resolved === 1 ? 'pass' : gate.promise)
    await w.admit('one')
    await until(() => resolved === 2, 'the push of the settled call')
    await quiet()
    expect(w.record('one')).toBeUndefined()
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
    gate.resolve('pass')
  })

  it('answers settled for a call whose result is saved and acknowledged', async () => {
    const w = await started()
    await w.register(scriptedReceiver().receiver)
    await w.admit('one')
    await until(() => w.record('one')?.cleanup === 'released', 'the released result')
    await quiet()
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
  })

  describe('while the only thing the driver is owed is a wake 38 minutes away', () => {
    const later = () => new Date(Date.now() + 38 * 60_000).toISOString()
    const unreadable = (w: ReturnType<typeof world>) =>
      until(
        () => w.warnings.some(text => text.includes('could not be frozen (recovery)')),
        'the unreadable recovery',
      )

    it('does not hold a settled call whose result nobody pushes', async () => {
      const w = await started()
      w.hooks.loadRecovery = settled => (settled ? 'deny' : 'pass')
      await w.admit('one')
      await unreadable(w)
      await quiet()
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
      unbox(await w.wakeNotBefore('one', later()))
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
    })

    it('answers settled for a settled call whose push waits to try again', async () => {
      const w = await started()
      w.hooks.loadRecovery = settled => (settled ? 'fail' : 'pass')
      await w.admit('one')
      await unreadable(w)
      await quiet()
      unbox(await w.wakeNotBefore('one', later()))
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
    })

    it('holds an open call, also while the push looks at it', async () => {
      const w = await started()
      w.hooks.resolve = () => 'refuse'
      await w.admit('one')
      await quiet()
      unbox(await w.wakeNotBefore('one', later()))
      const gate = Promise.withResolvers<'refuse'>()
      let looked = 0
      w.hooks.resolve = () => {
        looked += 1
        return gate.promise
      }
      w.ledger.write(w.owedRecord('one'))
      await w.register(scriptedReceiver().receiver)
      await until(() => looked === 1, 'the push of the open call')
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'holding' })
      gate.resolve('refuse')
    })
  })

  describe('once the stored rows of a call do not read', () => {
    /** The commands asked on the call since the rows stopped reading. */
    function damaged(w: ReturnType<typeof world>) {
      const asked: string[] = []
      w.hooks.unreadable = command => {
        asked.push(command)
        return true
      }
      return asked
    }

    it('ends the drive for good and answers lost, where a store that cannot answer now is asked again', async () => {
      const w = await started()
      const gate = Promise.withResolvers<void>()
      let sending = 0
      w.hooks.acquire = () => {
        sending += 1
        return gate.promise
      }
      await w.admit('one')
      await until(() => sending === 1, 'the send under way')
      const asked = damaged(w)
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'holding' })
      gate.resolve()
      await until(
        () => w.warnings.some(text => text.includes('drive ended with invalid')),
        'the ended drive',
      )
      await quiet()
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
      const before = asked.length
      await quiet()
      expect(asked.length).toBe(before)
    })

    it('stops the push of a settled call: its result is offered once more, and then the call is lost', async () => {
      const w = await started()
      const scripted = scriptedReceiver()
      scripted.state.next = Array.from({ length: 200 }, () => 'unknown' as const)
      await w.register(scripted.receiver)
      await w.admit('one')
      await until(
        () => w.record('one')?.result?.standing.status === 'unknown',
        'the unknown outcome',
      )
      damaged(w)
      await until(
        () => w.warnings.some(text => text.includes('could not be frozen (recovery)')),
        'the unreadable recovery',
      )
      await quiet()
      expect(unbox(await w.contact('one'))).toEqual({ kind: 'lost', evidence: lock('mcall_one') })
    })

    it('leaves the cleanup of a confirmed result alone, and does not read the call again', async () => {
      const w = await started({ lostContact: lock, limits: { ...LIMITS, delaysMs: [5] } })
      await w.register(scriptedReceiver().receiver)
      let reads = 0
      w.hooks.unreadable = command => {
        if (command !== 'loadRecovery' || w.record('one')?.result?.standing.status !== 'saved')
          return false
        reads += 1
        return true
      }
      await w.admit('one')
      await until(() => reads > 0, 'the cleanup that reads the call')
      await quiet()
      const before = reads
      await quiet()
      expect(reads).toBe(before)
    })
  })

  it('answers settled for a settled call that a drive still runs', async () => {
    const w = await started()
    w.hooks.loadRecovery = settled => (settled ? 'deny' : 'pass')
    await w.admit('one')
    await until(
      () => w.warnings.some(text => text.includes('could not be frozen (recovery)')),
      'the refused recovery',
    )
    await quiet()
    const gate = Promise.withResolvers<'pass'>()
    w.hooks.resolve = () => gate.promise
    unbox(await w.wakeNotBefore('one', new Date(0).toISOString()))
    expect(unbox(await w.contact('one'))).toEqual({ kind: 'settled' })
    gate.resolve('pass')
  })
})
