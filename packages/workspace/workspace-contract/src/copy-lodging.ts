/** The directory of a copy, by what is on record of it. `whole`: it stands, and may hold more than was recorded of it last. From `going` on what it had last is settled, and nothing is recorded from there any more. `coming`: it is laid out beside its place, so nothing that is at the place counts. */
export type Lodging =
  | Readonly<{ kind: 'whole' }>
  | Readonly<{ kind: 'going'; token: string }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'coming'; token: string; sinceMs: number }>

/** Whoever takes it away or lays it out looked at the place first, at `sinceMs`, while it was as in `seen`: if it is otherwise by now, so may the place be. `stand-again`: it is a copy again as it stands. `went`: whoever took it away under that token is through. `came`: what was laid out under that token is at the place. The latest token alone counts: one that is slow ends nothing of a later one. */
export type LodgingAct =
  | Readonly<{ act: 'stand-again' }>
  | Readonly<{ act: 'lay-anew'; token: string; seen: Lodging; nowMs: number }>
  | Readonly<{ act: 'go'; token: string; seen: Lodging; sinceMs: number }>
  | Readonly<{ act: 'went'; token: string }>
  | Readonly<{ act: 'came'; token: string }>

export type LodgingDecision =
  | Readonly<{ kind: 'do'; next: Lodging }>
  /** It is so already: whoever asked goes on with it. */
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'refused'; reason: 'not-there' | 'coming-back' | 'superseded' }>

/** Whoever lays one out and has not ended it by then is gone. One who wants it back waits for nobody. */
export const LAID_WITHIN_MS = 10 * 60_000

const WHOLE: Lodging = { kind: 'whole' }
const GONE: Lodging = { kind: 'gone' }
const go = (next: Lodging): LodgingDecision => ({ kind: 'do', next })
const refused = (reason: 'not-there' | 'coming-back' | 'superseded'): LodgingDecision => ({
  kind: 'refused',
  reason,
})
const UNCHANGED: LodgingDecision = { kind: 'unchanged' }

type Of<K extends Lodging['kind']> = Extract<Lodging, { kind: K }>
type By<A extends LodgingAct['act']> = Extract<LodgingAct, { act: A }>
type Row<K extends Lodging['kind']> = Readonly<{
  [A in LodgingAct['act']]: (now: Of<K>, by: By<A>) => LodgingDecision
}>

const tokenOf = (of: Lodging): string => ('token' in of ? of.token : '')
const isAs = (now: Lodging, seen: Lodging): boolean =>
  now.kind === seen.kind && tokenOf(now) === tokenOf(seen)
const layAnew = (now: Lodging, { token, seen, nowMs: sinceMs }: By<'lay-anew'>) =>
  isAs(now, seen) ? go({ kind: 'coming', token, sinceMs }) : refused('superseded')
const takeAway = (now: Lodging, { token, seen }: By<'go'>) =>
  isAs(now, seen) ? go({ kind: 'going', token }) : refused('superseded')

const TABLE: { readonly [K in Lodging['kind']]: Row<K> } = {
  whole: {
    'stand-again': () => go(WHOLE),
    'lay-anew': layAnew,
    go: takeAway,
    went: () => refused('superseded'),
    came: () => refused('superseded'),
  },
  going: {
    'stand-again': () => refused('not-there'),
    'lay-anew': layAnew,
    go: takeAway,
    went: ({ token }, by) => (token === by.token ? go(GONE) : refused('superseded')),
    came: () => refused('superseded'),
  },
  gone: {
    'stand-again': () => refused('not-there'),
    'lay-anew': layAnew,
    go: () => UNCHANGED,
    went: () => UNCHANGED,
    came: () => refused('superseded'),
  },
  coming: {
    'stand-again': () => refused('not-there'),
    'lay-anew': layAnew,
    go: (now, by) =>
      by.sinceMs - now.sinceMs < LAID_WITHIN_MS ? refused('coming-back') : takeAway(now, by),
    went: () => refused('superseded'),
    came: ({ token }, by) => (token === by.token ? go(WHOLE) : refused('superseded')),
  },
}

export function onLodging(now: Lodging, by: LodgingAct): LodgingDecision {
  const cell = TABLE[now.kind][by.act] as (now: Lodging, by: LodgingAct) => LodgingDecision
  return cell(now, by)
}

/** What a copy had last is taken from its directory only while that is whole. */
export const isRecordedFrom = ({ kind }: Lodging): boolean => kind === 'whole'
