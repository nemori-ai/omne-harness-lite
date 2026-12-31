import type {
  FixedRequestHead,
  JobAnswer,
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

/** How long the upstream may take over a job: what the profile gives a generation, what the caller gives a batch. */
function spanOf(demand: Readonly<{ batch?: true }>, request: FixedRequestHead): string | null {
  if (request.kind === 'generation') return request.deadlineMs
  return request.kind === 'llm' && demand.batch === true
    ? (request.batchFirst?.waitMs ?? null)
    : null
}

export type FollowIntervals = Readonly<{
  jobFollowIntervalMs: number
  batchFollowIntervalMs: number
  unkeptDelaysMs: readonly number[]
}>
export const followIntervals = (given: Partial<FollowIntervals>): FollowIntervals => ({
  jobFollowIntervalMs: given.jobFollowIntervalMs ?? 1000,
  batchFollowIntervalMs: given.batchFollowIntervalMs ?? 15_000,
  unkeptDelaysMs: given.unkeptDelaysMs ?? [1000, 5000, 30_000],
})

type Followed = { readonly demand: Readonly<{ batch?: true }>; due?: string; unkept?: number }

function pauseOf(intervals: FollowIntervals, { demand, unkept = 0 }: Followed): number {
  const { jobFollowIntervalMs, batchFollowIntervalMs, unkeptDelaysMs } = intervals
  const longer = unkeptDelaysMs[Math.min(unkept, unkeptDelaysMs.length) - 1]
  return longer ?? (demand.batch === true ? batchFollowIntervalMs : jobFollowIntervalMs)
}

/** When a job is looked at next: after the interval of its kind, or a longer one each time media keeps its products out, and no later than just past its deadline. */
export function nextLook(
  now: string,
  intervals: FollowIntervals,
  entry: Followed,
  answer?: Pick<JobAnswer, 'kind'>,
): string {
  entry.unkept = answer?.kind === 'unkept' ? (entry.unkept ?? 0) + 1 : 0
  const at = Date.parse(now)
  const next = at + pauseOf(intervals, entry)
  const past = Date.parse(entry.due ?? '') + 1
  return new Date(past > at ? Math.min(next, past) : next).toISOString()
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
  const span = spanOf(entry.demand, request)
  if (span === null) return false
  const stored = entry.due === undefined ? storedDue(request) : undefined
  if (stored !== undefined) entry.due = stored
  if (entry.due === undefined) {
    const records = await deps.commands.dispatches(entry.demand)
    if ('failure' in records) return false
    const sent = records.ok.find(item => item.dispatch === entry.demand.dispatch)?.instants?.sent
    const due = upstreamDue(span, sent ?? null, deps.clock.now())
    if (due === null) return false
    entry.due = due
  }
  return deadlinePassed(deps.clock.now(), entry.due)
}
