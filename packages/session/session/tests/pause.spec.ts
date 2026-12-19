// The holder of a paused unit ends the open Run and resumes nothing (SE-53 of #2381): the end is written as a
// failure with the count, and a recovery that was already under way when the pause came backs off.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type AgentDrivePort,
  type ExecutionStatus,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

const suspended: ExecutionStatus = {
  revision: 'revision-7',
  state: 'suspended',
  attachment: 'detached',
  lost: null,
  conclusion: null,
  evidence: evidence('history'),
}

async function acceptedRun(): Promise<Harness> {
  const h = await harness({ backend: memoryBackend, advance: true })
  open.push(h)
  await h.create()
  await h.accept('input-1')
  await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
  return h
}

function handedOver(h: Harness) {
  const detach = vi.fn<AgentDrivePort['detach']>(async () => ({ ok: evidence('handover') }))
  const resume = vi.fn<AgentDrivePort['resume']>(async () => ({
    ok: { revision: 'revision-8', evidence: evidence('resumed') },
  }))
  h.drive.detach = detach
  h.drive.resume = resume
  return { detach, resume }
}

const pause = (h: Harness, traced: string | null = null) =>
  h.faces('coordinator').work.pauseRun({
    principal: 'system:coordinator',
    tenant: TENANT_A,
    session: h.access().session,
    interruptions: 3,
    traced,
  })

describe('a paused unit ends its open Run', () => {
  it('as failed, with the count in its end, and the Agent is neither detached nor resumed', async () => {
    const h = await acceptedRun()
    const agent = handedOver(h)
    h.drive.inspect = async () => ({ ok: suspended })
    const run = (await read(h)).run
    expect(succeeded(await pause(h), 'pauseRun')).toMatchObject({
      kind: 'ended',
      terminal: { run: run.kind === 'active' ? run.run : '', outcome: 'failed' },
    })
    succeeded(await h.instance.maintain(TENANT_A), 'maintain')
    expect((await read(h)).run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(agent.detach).not.toHaveBeenCalled()
    expect(agent.resume).not.toHaveBeenCalled()
  })

  it('a recovery that was already asking about the Run when the pause came backs off before it detaches', async () => {
    const h = await acceptedRun()
    const agent = handedOver(h)
    let asked = (): void => undefined
    const asking = new Promise<void>(resolve => {
      asked = resolve
    })
    let answer = (): void => undefined
    const answered = new Promise<void>(resolve => {
      answer = resolve
    })
    h.drive.inspect = async () => {
      asked()
      await answered
      return { ok: suspended }
    }
    const scanning = h.instance.maintain(TENANT_A)
    await asking
    const pausing = pause(h)
    answer()
    expect(succeeded(await pausing, 'pauseRun').kind).toBe('ended')
    succeeded(await scanning, 'maintain')
    expect(agent.detach).not.toHaveBeenCalled()
    expect(agent.resume).not.toHaveBeenCalled()
  })

  it('answers that no Run is open when the session has none, and writes nothing', async () => {
    const h = await acceptedRun()
    succeeded(await pause(h), 'pauseRun')
    const before = await read(h)
    expect(succeeded(await pause(h), 'pauseRun')).toEqual({ kind: 'no-open-run' })
    expect((await read(h)).revision).toEqual(before.revision)
  })

  it('a retry the session refuses changes nothing: it still waits on the paused Run', async () => {
    const h = await acceptedRun()
    succeeded(await pause(h), 'pauseRun')
    const before = await read(h)
    const refused = await h.faces('intake').work.retryRun({
      ...h.access(),
      operation: operationId('retry-another'),
      run: 'run_not_the_paused_one' as never,
    })
    expect(refused).toHaveProperty('failure')
    const after = await read(h)
    expect(after.revision).toEqual(before.revision)
    expect(after.run).toEqual(before.run)
    expect(after.awaitingPerson).toBe(true)
  })

  it('is not offered to a caller other than the coordinator', async () => {
    const h = await acceptedRun()
    const answer = await h.faces('maintainer').work.pauseRun({
      principal: 'system:maintainer',
      tenant: TENANT_A,
      session: h.access().session,
      interruptions: 3,
      traced: null,
    })
    expect(answer).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
