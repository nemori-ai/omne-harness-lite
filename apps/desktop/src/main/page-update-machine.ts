/** One version the server supplies, as `page-bundles/v1` lists it; the digest of its manifest names it. */
export type Offered = Readonly<{
  version: string
  digest: string
  note: string
  publisher: string
  time: string
  commit: string
}>

export type UpdateState =
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'downloading' | 'trying' | 'asking' | 'waiting'; offered: Offered }>

/** Where the update stands, and the versions refused once: they are not downloaded again. */
export type Update = Readonly<{ state: UpdateState; refused: readonly string[] }>

export type UpdateEvent =
  /** What the server supplies now, oldest first, and the digest of the version served now. */
  | Readonly<{ kind: 'listed'; versions: readonly Offered[]; serving: string }>
  | Readonly<{ kind: 'downloaded' | 'ready' | 'now' | 'later'; offered: Offered }>
  | Readonly<{ kind: 'failed' | 'not-ready'; offered: Offered; reason: string }>
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'restarted' }>

export type UpdateEffect =
  | Readonly<{
      kind: 'download' | 'discard' | 'try' | 'stop-trying' | 'ask' | 'withdraw' | 'switch'
      offered: Offered
    }>
  | Readonly<{
      kind: 'tell'
      notice: Readonly<{ kind: 'refused'; version: string; reason: string }>
    }>

export type UpdateStep = Readonly<{ update: Update; effects: readonly UpdateEffect[] }>

export const UPDATE_START: Update = { state: { kind: 'unknown' }, refused: [] }

const UNKNOWN: UpdateState = { kind: 'unknown' }

function targetOf(update: Update, event: Extract<UpdateEvent, { kind: 'listed' }>) {
  const newest = event.versions.at(-1)
  if (newest === undefined || newest.digest === event.serving) return undefined
  return update.refused.includes(newest.digest) ? undefined : newest
}

/** What the server's list does to a version in hand: it stays, it gives way to a newer one, or it is no longer there. */
function onListed(update: Update, event: Extract<UpdateEvent, { kind: 'listed' }>): UpdateStep {
  const { state } = update
  const target = targetOf(update, event)
  const download = (offered: Offered, before: readonly UpdateEffect[]): UpdateStep => ({
    update: { ...update, state: { kind: 'downloading', offered } },
    effects: [...before, { kind: 'download', offered }],
  })
  if (state.kind === 'unknown')
    return target === undefined ? { update, effects: [] } : download(target, [])
  const { offered } = state
  const alreadyServing = offered.digest === event.serving
  const kept = !alreadyServing && event.versions.some(each => each.digest === offered.digest)
  const newer = target !== undefined && target.digest !== offered.digest ? target : undefined
  if (kept && newer === undefined) return { update, effects: [] }
  const leave = LEAVING[state.kind](offered, newer !== undefined || alreadyServing)
  if (leave === undefined) return { update, effects: [] }
  if (newer !== undefined) return download(newer, leave)
  return { update: { ...update, state: UNKNOWN }, effects: leave }
}

const LEAVING: Readonly<
  Record<
    Exclude<UpdateState['kind'], 'unknown'>,
    (offered: Offered, newer: boolean) => readonly UpdateEffect[] | undefined
  >
> = {
  downloading: offered => [{ kind: 'discard', offered }],
  // What was installed stays; only a newer version stops the try.
  trying: (offered, newer) => (newer ? [{ kind: 'stop-trying', offered }] : undefined),
  asking: offered => [{ kind: 'withdraw', offered }],
  waiting: () => [],
}

const RESTARTED: Readonly<Record<UpdateState['kind'], (update: Update) => UpdateStep>> = {
  unknown: update => ({ update, effects: [] }),
  downloading: update => ({ update: { ...update, state: UNKNOWN }, effects: [] }),
  trying: update => ({ update, effects: [{ kind: 'try', offered: heldOf(update) }] }),
  asking: update => ({ update, effects: [{ kind: 'ask', offered: heldOf(update) }] }),
  waiting: update => ({ update, effects: [] }),
}

function heldOf(update: Update): Offered {
  if (update.state.kind === 'unknown') throw new Error('no version is in hand')
  return update.state.offered
}

/** T5: what one event does to the update of the page bundle. An event about another version than the one in hand changes nothing. */
export function stepUpdate(update: Update, event: UpdateEvent): UpdateStep {
  const same: UpdateStep = { update, effects: [] }
  const { state } = update
  if (event.kind === 'listed') return onListed(update, event)
  if (event.kind === 'restarted') return RESTARTED[state.kind](update)
  if (state.kind === 'unknown') return same
  const { offered } = state
  const to = (next: UpdateState, effects: readonly UpdateEffect[] = []): UpdateStep => ({
    update: { ...update, state: next },
    effects,
  })
  const refuse = (reason: string): UpdateStep => ({
    update: { state: UNKNOWN, refused: [...update.refused, offered.digest] },
    effects: [{ kind: 'tell', notice: { kind: 'refused', version: offered.version, reason } }],
  })
  if (event.kind === 'idle') {
    if (state.kind === 'waiting') return to(UNKNOWN, [{ kind: 'switch', offered }])
    if (state.kind === 'asking')
      return to(UNKNOWN, [
        { kind: 'withdraw', offered },
        { kind: 'switch', offered },
      ])
    return same
  }
  if (event.offered.digest !== offered.digest) return same
  switch (`${state.kind}:${event.kind}`) {
    case 'downloading:downloaded':
      return to({ kind: 'trying', offered }, [{ kind: 'try', offered }])
    case 'trying:ready':
      return to({ kind: 'asking', offered }, [{ kind: 'ask', offered }])
    case 'asking:now':
    case 'waiting:now':
      return to(UNKNOWN, [{ kind: 'switch', offered }])
    case 'asking:later':
      return to({ kind: 'waiting', offered })
    case 'downloading:failed':
    case 'trying:not-ready':
      return refuse((event as Extract<UpdateEvent, { reason: string }>).reason)
    default:
      return same
  }
}
