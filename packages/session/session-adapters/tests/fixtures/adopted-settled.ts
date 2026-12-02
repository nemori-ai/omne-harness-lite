import {
  decodeActionId,
  decodeConsumptionId,
  type Authority,
  type CommandReceipt,
  type PendingCall,
} from '@omne-harness/agent-contract'
import type { ContextTarget } from '@omne-harness/request-context-contract'
import { operationId } from '@omne-harness/session-contract/testing'
import { invocation, m0Checkpoint, type FixedValues } from './adopted-request.ts'
import { ok, operation } from './common-journal.ts'
import { endOpened, refusedByModel } from './finish.ts'
import { append, at, callOf, issue, type LoopScene } from './loop-writes.ts'
import { handed, type SqlScene } from './sql-scene.ts'

type Opened = Readonly<{ receipt: CommandReceipt; authority: Authority }>
type View = LoopScene['view']

// A later Run names itself and takes every input waiting: a failed Run gives its input back.
export async function openHanded(s: SqlScene, view: View, run?: string): Promise<Opened> {
  const opened = ok(await view.loopJournal.openLoop(s.openInput))
  if (run === undefined) {
    ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
    return opened
  }
  const work = ok(await s.port.readWork(s.sessionAccess))
  for (const input of work.pending.filter(item => !work.handed.includes(item)))
    ok(
      await s.port.commit({
        access: s.sessionAccess,
        command: {
          kind: 'receive',
          input: {
            tenant: s.access.tenant,
            session: s.access.session,
            operation: operationId(`handed-${String(input)}-run-${run}`),
            fact: {
              kind: 'input-handover',
              input,
              execution: s.execution,
              result: { kind: 'accepted', receipt: opened.receipt.evidence },
            },
          },
        },
        guards: [],
      }),
    )
  return opened
}

type Values = FixedValues & Readonly<{ bytesOf?: string }>

/** The main model call `tag` and the request it adopts, with the record bytes of `bytesOf`. */
export function adoptedCall(s: LoopScene, target: ContextTarget, tag: string, values: Values = {}) {
  const made = m0Checkpoint(target, values.bytesOf ?? tag, values)
  const reference = invocation(target.tenant, tag) as never
  const fixed = { ...made.adoptedRequest.fixed, record: `preparation/${tag}` }
  const action = ok(decodeActionId(`loop-model-${tag}`))
  const pending: PendingCall = {
    kind: 'model',
    purpose: 'main',
    action,
    consumption: ok(decodeConsumptionId(`${s.execution}/model-${tag}`)),
    position: { owner: 'agent', work: s.execution, position: action, purpose: 'main' },
    fixed,
    reference,
  }
  const adopted = {
    request: { ...made.adoptedRequest, reference, fixed },
    coverage: made.adoptedContext,
  }
  return { pending, adopted, record: made.record }
}

/**
 * Issues the main model call `tag` adopting its request and answers it as failed: the adoption
 * stays the latest and nothing is open when the record ends.
 */
export async function adopt(
  s: SqlScene,
  view: View,
  target: ContextTarget,
  tag: string,
  values: Values = {},
) {
  const scene = { access: s.access, execution: s.execution, view }
  const { pending, adopted, record } = adoptedCall(scene, target, tag, values)
  await issue(scene, `m0-${tag}`, [pending], { adopted })
  const call = await callOf(scene, pending.action)
  const failed = { kind: 'model-refused', failure: 'denied' } as const
  ok(
    await append(scene, `m0-${tag}-answered`, {
      append: [
        {
          kind: 'fed',
          call,
          answer: { kind: 'failed', consumption: null, cause: failed, diagnostic: 'refused' },
        },
      ],
    }),
  )
  return record
}

export async function endAndSettle(s: SqlScene, view: View) {
  await endOpened(s, view, refusedByModel())
  await settleEnded(s, view)
}

/** Acknowledges all an ended execution emitted: the Agent side settles it, unless a mounted interpretation already did. */
export async function settleEnded(s: SqlScene, view: View) {
  const settledAlready = (answer: object): boolean =>
    'failure' in answer && (answer.failure as { kind?: string }).kind === 'terminal'
  const page = await view.journal.output.read({ ...at({ ...s, view }), after: null, limit: 100 })
  if (!settledAlready(page)) {
    const read = ok(page)
    const through = read.kind === 'page' ? read.events.at(-1)?.sequence : undefined
    if (through === undefined) throw new Error('the ended execution emitted nothing')
    const acknowledged = await view.journal.acknowledge({
      ...at({ ...s, view }),
      operation: operation('acknowledge-all'),
      through,
      receipt: null,
    })
    if (!settledAlready(acknowledged)) ok(acknowledged)
  }
  const settled = s.controls?.select(
    `SELECT settled FROM er_execution WHERE execution = '${s.execution}'`,
  ).rows[0]?.[0]
  if (settled === null || settled === undefined) throw new Error('the execution did not settle')
}
