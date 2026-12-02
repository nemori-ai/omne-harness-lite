import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type {
  AgentEventBody,
  AgentJournal,
  DurableEvidence,
  EventPage,
  Material,
  PendingCall,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { canonical } from '../src/testing/canonical.ts'
import { evidence, ok, operation } from './fixtures/common-journal.ts'
import { append, callOf, issue, nextCall, read } from './fixtures/loop-writes.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'
import { toolCall } from './fixtures/tool-call.ts'

type Associated = Extract<PendingCall, { kind: 'tool'; association: 'associated' }>

const requestOf = (name: string): Material<ContentBlock> => ({
  kind: 'facts',
  schema: {
    owner: 'agent',
    name: 'fixed-tool-request',
    revision: '1',
    digest: 'agent:fixed-tool-request/1',
  },
  value: { kind: 'string', value: name },
})

const rowDigest = (value: unknown) =>
  `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`

const count = (s: SqlScene, sql: string): number =>
  Number(s.controls?.select(sql).rows[0]?.[0] ?? -1)

const contents = (s: SqlScene, source: DurableEvidence) =>
  count(
    s,
    `SELECT COUNT(*) FROM er_item_content WHERE family = 'material' AND item = ${quoted(canonical(source))}`,
  )

const shared = (s: SqlScene, value: unknown) =>
  count(s, `SELECT COUNT(*) FROM sl_blob WHERE digest = ${quoted(rowDigest(value))}`)

const open = (s: SqlScene, source: DurableEvidence) =>
  count(
    s,
    `SELECT open FROM er_item WHERE family = 'material' AND item = ${quoted(canonical(source))}`,
  )

async function events(journal: AgentJournal<string>, s: SqlScene) {
  const bodies: AgentEventBody[] = []
  let after: string | null = null
  for (;;) {
    const page: EventPage = ok(
      await journal.output.read({ ...s.access, execution: s.execution, after, limit: 100 }),
    )
    if (page.kind !== 'page') throw new Error('event gap')
    bodies.push(...page.events.map(event => event.body))
    if (page.caughtUp || page.events.length === 0) return bodies
    after = page.next
  }
}

async function dispatching(name: string) {
  const s = await sqlScene(name)
  ok(await s.view.loopJournal.openLoop(s.openInput))
  const tool = toolCall(s.access.tenant, name)
  const value = requestOf(name)
  const request = ok(
    await s.view.materials.preserve({
      ...s.access,
      execution: s.execution,
      identity: 'request',
      consumer: tool.pending.position,
      value,
      readers: 'until-release',
    }),
  )
  const { reference: _reference, acceptance: _acceptance, ...rest } = tool.pending
  const intent: PendingCall = { ...rest, association: 'intent', fixed: request }
  const associated = (acceptance: Associated['acceptance']): PendingCall => ({
    ...tool.pending,
    fixed: request,
    acceptance,
  })
  const waits = [{ kind: 'producer' as const, pending: intent }]
  await issue(s, 'intent', [intent], { events: [{ kind: 'waiting', waits }] })
  const authority = (await read(s)).executionAttachment ?? (null as never)
  // Tool took the call: only the association of its effect moves.
  const associate = async (acceptance: Associated['acceptance']) =>
    ok(
      await append(s, 'associate', {
        append: [],
        effects: [{ action: intent.action, pending: associated(acceptance), authority }],
      }),
    )
  const ended = async (step: string) => {
    const call = await callOf(s, intent.action)
    const fed = { kind: 'fed', call, answer: { kind: 'inline', value: null } } as const
    ok(await append(s, step, { append: [fed] }))
  }
  // A Run cancelled before it sent the request: the cancel first, then the call handed over.
  const control = operation('cancel')
  const settle = async (step: 'cancelled' | 'handed-over') => {
    if (step === 'cancelled') {
      const command = { kind: 'cancel' as const, reason: evidence('cancel') }
      const at = { ...s.access, execution: s.execution }
      ok(await s.view.journal.control({ ...at, operation: control, command }))
      ok(await append(s, 'settle-cancelled', { append: [{ kind: 'cancelled', control }] }))
      return
    }
    const call = await callOf(s, intent.action)
    const handed = { kind: 'custody', call, action: null, why: 'cancel' } as const
    ok(await append(s, 'settle-handed-over', { append: [handed] }))
  }
  const readRequest = (view = s.view) => view.materials.read({ ...s.access, source: request })
  return { s, value, request, intent, associate, settle, ended, read: readRequest }
}

describe('the request of a Tool action, preserved with no reader once its holding ends', () => {
  it('is kept by the key of its item, not in the shared block table, while the action may still send it', async () => {
    const d = await dispatching('request-held')
    try {
      expect(contents(d.s, d.request)).toBe(1)
      expect(shared(d.s, d.value)).toBe(0)
      expect(ok(await d.read(d.s.fresh()))).toEqual(d.value)
    } finally {
      await d.s.close()
    }
  })

  it('is let go in the commit that records the Tool accepted it: its content row is gone, its facts stay', async () => {
    const d = await dispatching('request-accepted')
    try {
      await d.associate('accepted')
      expect(contents(d.s, d.request)).toBe(0)
      expect(open(d.s, d.request)).toBe(0)
      expect(count(d.s, `SELECT COUNT(*) FROM er_fact WHERE kind = 'material.preserved'`)).toBe(1)
      expect(await d.read()).toEqual({ failure: { kind: 'reclaimed' } })
      expect(await d.read(d.s.fresh())).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await d.s.close()
    }
  })

  it('stays held when the commit of the Tool is unknown, reads the same after a restart, and goes once the call ends', async () => {
    const d = await dispatching('request-unknown')
    try {
      await d.associate('unknown')
      expect(contents(d.s, d.request)).toBe(1)
      expect(open(d.s, d.request)).toBe(1)
      expect(ok(await d.read(d.s.fresh()))).toEqual(d.value)
      await d.ended('call-ended')
      expect(contents(d.s, d.request)).toBe(0)
    } finally {
      await d.s.close()
    }
  })

  it('stays held as an intent when the association is unknown, so the same request is read to send again', async () => {
    const d = await dispatching('request-association-unknown')
    try {
      const fresh = d.s.fresh()
      ok(await fresh.loopJournal.loadLoop({ ...d.s.access, execution: d.s.execution }))
      expect(ok(await d.read(fresh))).toEqual(d.value)
      expect(contents(d.s, d.request)).toBe(1)
    } finally {
      await d.s.close()
    }
  })

  it('goes when the Run is cancelled without sending it, once the call is handed over after the cancel', async () => {
    const d = await dispatching('request-cancelled')
    try {
      await d.settle('cancelled')
      expect(contents(d.s, d.request)).toBe(1)
      await d.settle('handed-over')
      expect(contents(d.s, d.request)).toBe(0)
      const fresh = d.s.fresh()
      ok(await fresh.loopJournal.loadLoop({ ...d.s.access, execution: d.s.execution }))
      expect(await d.read(fresh)).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await d.s.close()
    }
  })

  it('leaves a material with readers and the same content as it was: its block stays shared and reads', async () => {
    const d = await dispatching('request-same-content')
    try {
      const kept = ok(
        await d.s.view.materials.preserve({
          ...d.s.access,
          execution: d.s.execution,
          identity: 'kept',
          consumer: { owner: 'suite', work: 'work', position: 'at', purpose: 'action' },
          value: d.value,
        }),
      )
      expect(kept).not.toEqual(d.request)
      expect(shared(d.s, d.value)).toBe(1)
      await d.associate('accepted')
      expect(contents(d.s, d.request)).toBe(0)
      expect(shared(d.s, d.value)).toBe(1)
      expect(ok(await d.s.fresh().materials.read({ ...d.s.access, source: kept }))).toEqual(d.value)
      expect(await d.read(d.s.fresh())).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await d.s.close()
    }
  })

  it('leaves the events as they were, and a Run that asks to finish after the Tool accepted loads cold', async () => {
    const d = await dispatching('request-events')
    try {
      const before = await events(d.s.fresh().journal, d.s)
      expect(before.length).toBeGreaterThan(0)
      await d.associate('accepted')
      expect(await events(d.s.fresh().journal, d.s)).toEqual(before)
      const finish = { kind: 'finish', outcome: { kind: 'complete' } } as const
      const call = nextCall(await read(d.s))
      ok(await append(d.s, 'asks-finish', { append: [{ kind: 'issued', call, target: finish }] }))
      const fresh = d.s.fresh()
      const loaded = ok(
        await fresh.loopJournal.loadLoop({ ...d.s.access, execution: d.s.execution }),
      )
      expect(loaded.entries.at(-1)).toMatchObject({ kind: 'issued', target: finish })
      expect(await events(fresh.journal, d.s)).toEqual(before)
      expect(await d.read(fresh)).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await d.s.close()
    }
  })

  it('reports a held request whose content is gone, and does not take it as released', async () => {
    const d = await dispatching('request-lost')
    try {
      d.s.controls?.select(
        `DELETE FROM er_item_content WHERE item = ${quoted(canonical(d.request))}`,
      )
      const fresh = d.s.fresh()
      const loaded = await fresh.loopJournal.loadLoop({ ...d.s.access, execution: d.s.execution })
      expect(loaded).toMatchObject({ failure: { kind: 'unavailable' } })
      expect(await d.read(fresh)).toMatchObject({ failure: { kind: 'unavailable' } })
    } finally {
      await d.s.close()
    }
  })
})

/** A batch of two allowed actions; the request of the second is kept for it until its holding ends. */
async function batchOfTwo(name: string) {
  const s = await sqlScene(name)
  ok(await s.view.loopJournal.openLoop(s.openInput))
  const [a, b] = [toolCall(s.access.tenant, `${name}-a`), toolCall(s.access.tenant, `${name}-b`)]
  const call = nextCall(await read(s))
  const judged = (action: Associated['action']) =>
    [
      { kind: 'agent-pass', call, point: 'before_action', action, chain: [] },
      { kind: 'agent-passed', call, point: 'before_action', action, outcome: 'go', effect: null },
      {
        kind: 'judged',
        call,
        action,
        verdict: {
          kind: 'allowed',
          concurrent: false,
          request: null,
          admission: { evidence: evidence('admitted'), notice: null },
        },
      },
    ] as const
  const actions = [a.pending.action, b.pending.action]
  const asked = { kind: 'asked', call, target: { kind: 'act', actions }, request: null } as const
  ok(await append(s, 'judge', { append: [asked, ...judged(actions[0]!), ...judged(actions[1]!)] }))
  const preserve = (identity: string, purpose: string) =>
    s.view.materials.preserve({
      ...s.access,
      execution: s.execution,
      identity,
      consumer: { ...b.pending.position, position: b.pending.action, purpose },
      value: requestOf(identity),
      readers: 'until-release',
    })
  const value = requestOf('request-b')
  const kept = ok(await preserve('request-b', 'action'))
  const send = async (tool: typeof a) => {
    const authority = (await read(s)).executionAttachment ?? (null as never)
    const waits = [{ kind: 'producer' as const, pending: tool.pending }]
    ok(
      await append(s, `send-${tool.pending.action}`, {
        append: [{ kind: 'sent', call, action: tool.pending.action }],
        effects: [{ action: tool.pending.action, pending: tool.pending, authority }],
        events: [{ kind: 'waiting', waits }],
      }),
    )
  }
  /** Its result went to the background: the slot of the action is filled, so the next action may be sent. */
  const slot = async (tool: typeof a) => {
    const entry = {
      kind: 'slot',
      call,
      action: tool.pending.action,
      slot: { kind: 'background' },
    } as const
    ok(await append(s, `slot-${tool.pending.action}`, { append: [entry] }))
  }
  const fresh = (source: DurableEvidence) => s.fresh().materials.read({ ...s.access, source })
  return { s, a, b, call, value, kept, preserve, send, slot, fresh }
}

describe('the request of an action of a batch, kept before the action is sent', () => {
  it('stays held while the action has no slot, whatever the other actions of the batch append in between', async () => {
    const t = await batchOfTwo('batch-request-held')
    try {
      await t.send(t.a)
      expect(open(t.s, t.kept)).toBe(1)
      expect(ok(await t.fresh(t.kept))).toEqual(t.value)
    } finally {
      await t.s.close()
    }
  })

  it('goes in the commit that fills the slot of its action: its content row is gone and it reads reclaimed', async () => {
    const t = await batchOfTwo('batch-request-slot')
    try {
      await t.send(t.a)
      await t.slot(t.a)
      await t.send(t.b)
      expect(open(t.s, t.kept)).toBe(1)
      await t.slot(t.b)
      expect(open(t.s, t.kept)).toBe(0)
      expect(contents(t.s, t.kept)).toBe(0)
      expect(await t.fresh(t.kept)).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await t.s.close()
    }
  })

  it('goes when the Run is cancelled after its action was sent, once the action is handed over', async () => {
    const t = await batchOfTwo('batch-request-cancelled')
    try {
      await t.send(t.a)
      await t.slot(t.a)
      await t.send(t.b)
      const control = operation('cancel')
      const command = { kind: 'cancel' as const, reason: evidence('cancel') }
      ok(
        await t.s.view.journal.control({
          ...t.s.access,
          execution: t.s.execution,
          operation: control,
          command,
        }),
      )
      ok(await append(t.s, 'cancelled', { append: [{ kind: 'cancelled', control }] }))
      expect(open(t.s, t.kept)).toBe(1)
      const handed = {
        kind: 'custody',
        call: t.call,
        action: t.b.pending.action,
        why: 'cancel',
      } as const
      ok(await append(t.s, 'handed-over-b', { append: [handed] }))
      expect(open(t.s, t.kept)).toBe(0)
      expect(await t.fresh(t.kept)).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await t.s.close()
    }
  })

  it('keeps only what is kept for the action: a material at the same position for another purpose goes', async () => {
    const t = await batchOfTwo('batch-request-purpose')
    try {
      const other = ok(await t.preserve('model-b', 'model'))
      await t.send(t.a)
      expect(open(t.s, t.kept)).toBe(1)
      expect(open(t.s, other)).toBe(0)
      expect(await t.fresh(other)).toEqual({ failure: { kind: 'reclaimed' } })
    } finally {
      await t.s.close()
    }
  })
})
