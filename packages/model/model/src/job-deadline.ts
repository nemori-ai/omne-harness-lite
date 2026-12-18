import type {
  FixedRequestHead,
  ModelClock,
  ModelCommands,
  SendDemand,
} from '@omne-harness/model-contract/provider'

/** Whether the clock has passed the deadline; a moment either side cannot be read decides nothing. */
export function deadlinePassed(now: string, deadline: string): boolean {
  const at = Date.parse(now)
  const due = Date.parse(deadline)
  return !Number.isNaN(at) && !Number.isNaN(due) && at > due
}

/** When the upstream must have ended: its span from the moment the request left, or, when that moment was not kept, from a later one. */
export function upstreamDue(spanMs: string, sent: string | null, later: string): string | null {
  const from = Date.parse(sent ?? later)
  const span = Number(spanMs)
  return Number.isNaN(from) || !Number.isSafeInteger(span)
    ? null
    : new Date(from + span).toISOString()
}

/** A request stored before the deadline moved to the send carries the instant it must end by; it keeps it. */
function storedDue(request: object): string | undefined {
  const { deadline } = request as { readonly deadline?: unknown }
  return typeof deadline === 'string' ? deadline : undefined
}

/** Whether a followed job is past its deadline, counted from when its request left. What cannot be read decides nothing. */
export async function jobOverdue<P>(
  deps: Readonly<{
    commands: Pick<ModelCommands<P>, 'dispatches'>
    clock: Pick<ModelClock, 'now'>
  }>,
  entry: { readonly demand: SendDemand<P>; due?: string },
  request: FixedRequestHead,
): Promise<boolean> {
  if (request.kind !== 'generation') return false
  const stored = entry.due === undefined ? storedDue(request) : undefined
  if (stored !== undefined) entry.due = stored
  if (entry.due === undefined) {
    const records = await deps.commands.dispatches(entry.demand)
    if ('failure' in records) return false
    const sent = records.ok.find(item => item.dispatch === entry.demand.dispatch)?.instants?.sent
    const due = upstreamDue(request.deadlineMs, sent ?? null, deps.clock.now())
    if (due === null) return false
    entry.due = due
  }
  return deadlinePassed(deps.clock.now(), entry.due)
}
