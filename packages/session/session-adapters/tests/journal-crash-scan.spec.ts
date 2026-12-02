import { describe, expect, it } from 'vitest'
import type { Outcome } from '@omne-harness/operation-result'
import {
  decodeActionId,
  decodeConsumptionId,
  type Authority,
  type LoopJournalCommit,
  type PendingCall,
} from '@omne-harness/agent-contract'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import type { ContextTarget } from '@omne-harness/request-context-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import { m0Checkpoint } from './fixtures/adopted-request.ts'
import { ok, operation } from './fixtures/common-journal.ts'
import {
  askedOf,
  commitOf,
  issueWrite,
  nextCall,
  read,
  type LoopScene,
} from './fixtures/loop-writes.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'
import { toolCall } from './fixtures/tool-call.ts'

type View = LoopScene['view']

const scope = ok(decodeScopeRef({ ref: 'scope:crash-scan' }))
const targetOf = (s: SqlScene): ContextTarget => ({ tenant: s.access.tenant, scope })

function sceneOptions(s: SqlScene) {
  return {
    storage: s.storage,
    tenantDomainLookup: {
      lookup: () => Promise.resolve({ kind: 'ready' as const, domain: s.domain }),
    },
    sessionAccessCheck: {
      check: () => Promise.resolve({ kind: 'allowed' as const, evidence: evidence('access') }),
    },
    combination: s.combination,
  }
}

const cold = (s: SqlScene): View =>
  createSessionLogJournal<string>(sceneOptions(s)).forSession(s.access)

type Step = (view: View) => Promise<Outcome<unknown, unknown>>

/** One append, made once on what the first view read and committed through whichever view runs it. */
function appendStep(
  s: SqlScene,
  authority: Authority,
  name: string,
  write: (view: View) => Promise<LoopJournalCommit<string>>,
): Step {
  let input: LoopJournalCommit<string> | null = null
  return async view => {
    input ??= { ...(await write(view)), authority }
    return view.loopJournal.appendLoop(input)
  }
}

function scriptOf(s: SqlScene, authority: Authority): Step[] {
  const a = toolCall(s.access.tenant, 'scan-a')
  const b = toolCall(s.access.tenant, 'scan-b')
  const { adoptedRequest, adoptedContext } = m0Checkpoint(targetOf(s), 'scan')
  const action = ok(decodeActionId('scan-m0'))
  const model: PendingCall = {
    kind: 'model',
    purpose: 'main',
    action,
    consumption: ok(decodeConsumptionId(`${s.execution}/scan-m0`)),
    position: { owner: 'agent', work: s.execution, position: action, purpose: 'main' },
    fixed: adoptedRequest.fixed,
    reference: adoptedRequest.reference,
  }
  const at = (view: View) => ({ access: s.access, execution: s.execution, view })
  const adopted = { request: adoptedRequest, coverage: adoptedContext }
  return [
    appendStep(s, authority, 'c1-effect-a', view =>
      issueWrite(at(view), 'c1-effect-a', [a.pending]),
    ),
    appendStep(s, authority, 'c2-m0', view => issueWrite(at(view), 'c2-m0', [model], { adopted })),
    appendStep(s, authority, 'c3-effect-b', view =>
      issueWrite(at(view), 'c3-effect-b', [b.pending]),
    ),
    appendStep(s, authority, 'c4-move', async view => {
      const append = [askedOf(nextCall(await read(at(view))), 'c4-move')]
      return commitOf(at(view), 'c4-move', { append })
    }),
  ]
}

type FactRow = Readonly<{ pub: number; ord: number; kind: string }>

function factRows(s: SqlScene): FactRow[] {
  const rows = s.controls?.select(
    `SELECT pub, ord, kind FROM er_fact WHERE session = '${s.access.session}' ORDER BY pub, ord`,
  ).rows
  return (rows ?? []).map(row => ({
    pub: Number(row[0]),
    ord: Number(row[1]),
    kind: String(row[2]),
  }))
}

function published(s: SqlScene): number {
  const row = s.controls?.select(
    `SELECT published FROM er_root WHERE session = '${s.access.session}'`,
  ).rows[0]
  return Number(row?.[0] ?? 0)
}

async function outcomeOf(s: SqlScene, view: View) {
  const loaded = ok(await view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
  return {
    rows: factRows(s),
    published: published(s),
    revision: String(loaded.revision),
    entries: loaded.entries,
    intents: factRows(s).filter(row => row.kind === 'call.intended').length,
  }
}

async function opened(name: string) {
  const s = await sqlScene(name)
  const open = ok(await s.view.loopJournal.openLoop(s.openInput))
  return { s, authority: open.authority }
}

describe('the crash-point scan: a lost reply at each publication, a cold provider after it', () => {
  it('after every scan the facts are those of the run without the fault, row for row', async () => {
    const base = await opened('scan-base')
    const script = scriptOf(base.s, base.authority)
    for (const step of script) ok(await step(base.s.view))
    const expected = await outcomeOf(base.s, base.s.view)
    // Each call goes out with its effect: the two tool calls and the main model call that adopts.
    expect(expected.intents).toBe(3)
    expect(expected.published).toBeGreaterThanOrEqual(script.length + 1)

    for (let k = 0; k < script.length; k += 1) {
      const { s, authority } = await opened(`scan-${String(k)}`)
      const steps = scriptOf(s, authority)
      const warm = s.view
      for (const step of steps.slice(0, k)) ok(await step(warm))
      s.controls?.loseNextReply()
      expect(await steps[k]!(warm)).toMatchObject({ failure: { kind: 'commit-unknown' } })
      const after = cold(s)
      expect(await steps[k]!(after)).toHaveProperty('ok')
      for (const step of steps.slice(k + 1)) ok(await step(after))
      const got = await outcomeOf(s, after)
      expect(got.rows, `scan ${String(k)}`).toEqual(expected.rows)
      expect(got.published, `scan ${String(k)}`).toBe(expected.published)
      expect(got.revision, `scan ${String(k)}`).toBe(expected.revision)
      expect(got.entries, `scan ${String(k)}`).toEqual(expected.entries)
      const known = ok(
        await after.journal.query({
          ...s.access,
          execution: s.execution,
          operation: operation(nameOf(k)),
        }),
      )
      expect(known.kind).toBe('committed')
    }
  })
})

const nameOf = (k: number): string => ['c1-effect-a', 'c2-m0', 'c3-effect-b', 'c4-move'][k]!

describe('an append that brings no new fact', () => {
  it('is refused and writes nothing, and the retry of an append writes nothing either: a cold provider recognizes it', async () => {
    const { s, authority } = await opened('scan-envelope')
    const moved = appendStep(s, authority, 'moved', async view => {
      const at = { access: s.access, execution: s.execution, view }
      return commitOf(at, 'moved', { append: [askedOf(nextCall(await read(at)), 'moved')] })
    })
    const receipt = ok(await moved(s.view))
    const before = {
      published: published(s),
      rows: factRows(s),
      revision: (await read(s)).revision,
    }
    const empty = appendStep(s, authority, 'same', view =>
      commitOf({ access: s.access, execution: s.execution, view }, 'same', { append: [] }),
    )
    expect(await empty(s.view)).toMatchObject({ failure: { kind: 'invalid', field: 'append' } })
    expect(ok(await moved(s.view))).toEqual(receipt)
    expect({
      published: published(s),
      rows: factRows(s),
      revision: (await read(s)).revision,
    }).toEqual(before)
    const known = ok(
      await cold(s).journal.query({
        ...s.access,
        execution: s.execution,
        operation: operation('moved'),
      }),
    )
    expect(known).toEqual({ kind: 'committed', receipt })
  })
})
