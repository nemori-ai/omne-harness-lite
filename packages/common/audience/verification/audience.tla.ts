import {
  comes,
  leaves,
  NOBODY,
  PICTURES_AHEAD,
  takes,
  tells,
  type Audience,
  type Weight,
} from '../src/index.ts'

/** A picture that does not stand alone says only what is other than in the one before it. */
type Sight = Readonly<
  { kind: 'picture'; number: number; alone: boolean } | { kind: 'title'; number: number }
>
type Who = 1 | 2
const weigh = (sight: Sight): Weight =>
  sight.kind === 'picture'
    ? { as: 'picture', number: sight.number, alone: sight.alone }
    : { as: 'now', name: 'title', lasts: true }

let audience: Audience<Sight> = NOBODY
/** The last picture made, whether the next has to stand alone, and the title as it is. */
let made = 0
let isWanted = false
let title = 0
/** What each of them has on their screen; 0: nothing yet. */
let shows: Readonly<Record<Who, number>> = { 1: 0, 2: 0 }
let reads: Readonly<Record<Who, number>> = { 1: 0, 2: 0 }
let bad = ''
let steps = 0
const take = () => {
  if (steps >= 9) return false
  steps += 1
  return true
}
const isIn = (who: Who) => audience.lines.has(who)

export const doComes = (who: Who) => {
  if (isIn(who) || !take()) return
  const next = comes(audience, who, 100 * who)
  audience = next.audience
  isWanted = true
  shows = { ...shows, [who]: 0 }
  reads = { ...reads, [who]: 0 }
}
export const doLeaves = (who: Who) => {
  if (!isIn(who) || !take()) return
  const next = leaves(audience, who)
  audience = next.audience
  if (next.rest !== (audience.lines.size === 0))
    bad = 'pictures go on for nobody, or end for somebody'
}
/** One that stands alone may take a while: until then those come that were under way. */
export const doPicture = (prompt: boolean) => {
  if (audience.lines.size === 0 || !take()) return
  made += 1
  const alone = isWanted && prompt
  const next = tells(audience, { kind: 'picture', number: made, alone }, weigh)
  audience = next.audience
  isWanted = next.look !== null || (isWanted && !alone)
}
export const doTitle = () => {
  if (audience.lines.size === 0 || title >= 2 || !take()) return
  title += 1
  const next = tells(audience, { kind: 'title', number: title }, weigh)
  audience = next.audience
  if (next.look !== null) bad = 'a title asked for a picture'
}
export const doTakes = (who: Who) => {
  if (!isIn(who) || audience.lines.get(who)!.told.length === 0 || !take()) return
  const next = takes(audience, who, weigh)
  audience = next.audience
  const { sight } = next
  if (sight?.kind === 'title') reads = { ...reads, [who]: sight.number }
  if (sight?.kind !== 'picture') return
  if (!sight.alone && shows[who] !== sight.number - 1) bad = 'a picture without the one before it'
  shows = { ...shows, [who]: sight.number }
}

const picturesFor = (who: Who) =>
  (audience.lines.get(who)?.told ?? []).filter(({ kind }) => kind === 'picture')

export const invEveryPictureCanBeDrawnAndNoneIsMadeForNobody = () => bad === ''
export const invNobodyIsFarBehind = () =>
  picturesFor(1).length <= PICTURES_AHEAD && picturesFor(2).length <= PICTURES_AHEAD
/** Whoever fell behind is not left with a dead picture: one that stands alone is on its way. */
export const invWhoFellBehindIsHelpedUp = () =>
  ([1, 2] as const).every(who => audience.lines.get(who)?.lost !== true || isWanted)
export const invEachHearsTheTitleAsItIs = () =>
  ([1, 2] as const).every(
    who =>
      !isIn(who) ||
      reads[who] === title ||
      audience.lines.get(who)!.told.some(one => one.kind === 'title' && one.number === title),
  )
