// @module-tag slow
import { expect, it } from 'vitest'
import { judgeMessage } from '@omne-harness/message'
import type { AttachedNow } from '../src/cordis/working-directory-step.ts'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { sqlScene, takeInputs } from './fixtures/sql-scene.ts'
import { ok, evidence } from './fixtures/common-journal.ts'

it.each([4, 20])(
  'bounds preparation separately from publication races when %i reminders are waiting',
  async initial => {
    const s = await sqlScene('model-step-settlement', { storage: 'real' })
    try {
      ok(await s.view.loopJournal.openLoop(s.openInput))
      const snapshot = ok(await s.port.readWork(s.access))
      let pending = initial
      let refreshed = 0
      const holder = createSessionLogJournal<string>({
        storage: s.storage,
        combination: s.combination,
        tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: s.domain }) },
        sessionAccessCheck: {
          check: async () => ({ kind: 'allowed', evidence: evidence('allowed') }),
        },
        directory: {
          refresh: async () => {
            refreshed++
            return { kind: 'refreshed' as const }
          },
        },
        reminders: {
          prepare: async () => {
            const message = judgeMessage({
              id: `msg_${String(pending).padStart(22, '0')}`,
              role: 'system_reminder',
              blocks: [
                {
                  kind: 'text',
                  id: `prerequisite-${pending}`,
                  text: `owned prerequisite ${pending}`,
                  visibility: { toModel: true, toHuman: true },
                },
              ],
            })
            if (!('ok' in message) || message.ok.role !== 'system_reminder')
              throw new Error('invalid reminder')
            return {
              ok: {
                messages: pending > 0 ? [message.ok] : [],
                viewRevision: String(pending),
                advance: () => {
                  if (pending > 0) pending--
                },
              },
            }
          },
          forget() {},
          letGo() {},
        },
      })
      const view = holder.forSession(s.access)
      if (initial === 4) {
        await takeInputs(s, view)
        expect(pending).toBe(0)
        expect(refreshed).toBe(5)
      } else {
        await expect(takeInputs(s, view)).rejects.toThrow(
          'the model step prerequisites kept changing',
        )
        expect(pending).toBe(4)
        expect(refreshed).toBe(16)
      }
      expect(ok(await s.port.readWork(s.access)).revision).not.toBe(snapshot.revision)
    } finally {
      await s.close()
    }
  },
)

it('writes what the DRB of the session has attached now before the step that first works with it, once, and fails the step while that cannot be told', async () => {
  const s = await sqlScene('model-step-attached', { storage: 'real' })
  try {
    ok(await s.view.loopJournal.openLoop(s.openInput))
    const change = {
      kind: 'workspace',
      value: null,
      workspaceAttachment: null,
      drb: { drb: 'drb_1', basis: 'in-use@2' },
      attached: [{ workspace: 'wsp_1', instance: 'wsi_1', name: 'shop', writable: true }],
      by: { who: 'agent', session: 'another' },
      basis: evidence('attached'),
    } as const
    let answer: AttachedNow = { kind: 'unavailable', diagnostic: 'DRB is away' }
    let refreshed = 0
    const value = { state: 'drb', drb: 'drb_1', places: [], directory: '/', files: {} } as const
    const holder = createSessionLogJournal<string>({
      storage: s.storage,
      combination: s.combination,
      tenantDomainLookup: { lookup: async () => ({ kind: 'ready', domain: s.domain }) },
      sessionAccessCheck: {
        check: async () => ({ kind: 'allowed', evidence: evidence('allowed') }),
      },
      directory: {
        refresh: async ({ snapshot }) => {
          refreshed += 1
          const told = snapshot.changes?.some(each => each.kind === 'workspace') === true
          return told ? { kind: 'refreshed' } : { kind: 'commit', value }
        },
        attachedNow: async () => answer,
      },
    })
    const view = holder.forSession(s.access)
    const changes = async () =>
      (ok(await s.port.readWork(s.access)).changes ?? []).filter(each => each.kind === 'workspace')
    await expect(takeInputs(s, view)).rejects.toThrow('DRB is away')
    expect(await changes()).toEqual([])
    answer = { kind: 'read', change }
    await takeInputs(s, view)
    expect(await changes()).toEqual([change])
    expect(refreshed).toBe(3)
  } finally {
    await s.close()
  }
})
