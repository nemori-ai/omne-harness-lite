import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { Adoption, SessionAccess, SessionOperationId } from '@omne-harness/session-contract'
import {
  commitCall,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
} from './answers.ts'
import type { BackgroundCallPorts } from './background-calls.ts'
import { controlOperation, loginEntryOrigin } from './derivation.ts'
import type { LoopSelectionReading, LoopSelections, LoopTargets } from './ports.ts'

export type ReadLoopSelectionPorts = Readonly<{
  admit: BackgroundCallPorts['admit']
  loopSelections: () => LoopSelections | undefined
}>

export type SelectLoopPorts = BackgroundCallPorts &
  ReadLoopSelectionPorts &
  Readonly<{ loops: () => LoopTargets | undefined }>

type Read = Extract<LoopSelectionReading, { kind: 'read' }>
type Current = Read | Extract<LoopSelectionReading, { kind: 'refused' }> | 'unavailable'

async function current(
  ports: ReadLoopSelectionPorts,
  access: SessionAccess<Principal>,
): Promise<Current> {
  const selections = ports.loopSelections()
  if (selections === undefined) return 'unavailable'
  const read = await readCall(() => selections.read(access))
  return read === 'basis-unavailable' || read.kind === 'unavailable' ? 'unavailable' : read
}

/** The name as Agent judges it for this tenant and the definition of the session now; a check that cannot answer is unavailable. */
async function checked(
  ports: SelectLoopPorts,
  access: SessionAccess<Principal>,
  asked: Readonly<{ name: string; definition: Adoption }>,
): Promise<Answer<'select-loop'> | null> {
  const targets = ports.loops()
  if (targets === undefined) return UNAVAILABLE
  const check = await readCall(() =>
    targets.check({ principal: access.principal, tenant: access.tenant, ...asked }),
  )
  if (check === 'basis-unavailable' || check.kind === 'unavailable') return UNAVAILABLE
  if (check.kind !== 'refused') return null
  const { reason: refusal, detail } = check
  const reason = refusal === 'unknown-name' ? refusal : 'disabled'
  return { outcome: 'invalid', body: { reason, detail, refusal } }
}

/** The same value commits nothing; the same control identity still recalls a choice it committed. */
async function unchanged(
  admitted: Admitted,
  operation: SessionOperationId,
  body: Body<'select-loop'>,
): Promise<Answer<'select-loop'>> {
  const recalled = await readCall(() =>
    admitted.faces.work.queryOperation({ ...admitted.access, operation }),
  )
  if (recalled === 'basis-unavailable') return UNAVAILABLE
  if ('failure' in recalled) return refused('select-loop', recalled.failure)
  return recalled.ok.kind === 'committed'
    ? { outcome: 'succeeded', body: { controlId: body.controlId, loop: body.loop } }
    : { outcome: 'no-change', body: { loop: body.loop } }
}

export async function selectLoop(
  ports: SelectLoopPorts,
  login: LoginIdentity,
  body: Body<'select-loop'>,
): Promise<Answer<'select-loop'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const operation = controlOperation(caller.login, tenantText, access.session, body.controlId)
  const now = await current(ports, access)
  if (now === 'unavailable') return UNAVAILABLE
  if (now.kind === 'refused') return refused('select-loop', now.failure)
  if (now.loop === body.loop) return unchanged(admitted, operation, body)
  const { definition } = now
  const refusal =
    body.loop === null ? null : await checked(ports, access, { name: body.loop, definition })
  if (refusal !== null) return refusal
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation,
      declaration: {
        kind: 'loop',
        name: body.loop,
        authorization: loginEntryOrigin(caller.account, caller.login),
      },
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('select-loop', result.failure)
  return { outcome: 'succeeded', body: { controlId: body.controlId, loop: body.loop } }
}

export async function readLoopSelection(
  ports: ReadLoopSelectionPorts,
  login: LoginIdentity,
  body: Body<'read-loop-selection'>,
): Promise<Answer<'read-loop-selection'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const now = await current(ports, admitted.access)
  if (now === 'unavailable') return UNAVAILABLE
  if (now.kind === 'refused') return refused('read-loop-selection', now.failure)
  return {
    outcome: 'succeeded',
    body: { loop: now.loop, selected: now.selected, revision: now.revision },
  }
}
