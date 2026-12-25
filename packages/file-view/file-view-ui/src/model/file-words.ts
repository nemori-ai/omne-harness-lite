import type {
  DraftNotes,
  FileDraft,
  LostLines,
  Overlaps,
  Said,
  Leftover,
  SetAside,
  SourceFacts,
  TakenOut,
} from '@omne-harness/file-view-contract'
import type { LineSpan } from '@omne-harness/line-changes'
import type { DraftPlace } from './draft-shelf.ts'
import type { OpenedFile, OtherDraft } from './open-file.ts'

const MOST_PLACES = 5
export const NOT_UTF8 = '这份文件不是 UTF-8 编码，存回去会坏'

export type NoteTone = 'neutral' | 'info' | 'caution' | 'danger'

export type NamedAside = Readonly<{ aside: SetAside; name: string }>

/** What the one line under the head says, and what can be done about it. */
export type FileNote = Readonly<{ text: string; tone: NoteTone }> &
  (
    | Readonly<{ act?: undefined }>
    | Readonly<{ act: 'see-overlap'; overlap: number }>
    | Readonly<{ act: 'put-back'; lost: LostLines }>
    | Readonly<{ act: 'see-aside'; asides: readonly NamedAside[] }>
    | Readonly<{ act: 'give-up-unreadable' }>
  )

const sentence = (text: string): string => text.replace(/[。.]$/u, '')

function leftoverWords(leftovers: readonly Leftover[]): string {
  const met = leftovers.filter(({ isMet }) => isMet).length
  const parts = (count: number) => (count === 1 ? '那一份' : ` ${String(count)} 份`)
  if (met === leftovers.length) return `存的那一刻别的程序正往里写，它写下的${parts(met)}另外放着`
  return met === 0
    ? '这个文件上一次改到一半停下过，当时留下的一份另外放着'
    : '存的时候别的程序写下的、上一次停在半路留下的，都另外放着'
}

function namedLeftovers(leftovers: readonly Leftover[]): readonly NamedAside[] {
  const met = leftovers.filter(({ isMet }) => isMet)
  return leftovers.map(aside => {
    if (!aside.isMet) return { aside, name: '当时留下的那一份' }
    const place = met.length === 1 ? '那一份' : `第 ${String(met.indexOf(aside) + 1)} 份`
    return { aside, name: `它写下的${place}` }
  })
}

/** `第 2、6–8 行`. A span of no lines is where some were taken out, and is told apart. */
export function linesWords(spans: readonly LineSpan[]): string {
  const [there, gone] = [
    spans.filter(({ count }) => count > 0),
    spans.filter(({ count }) => count === 0),
  ]
  const more = spans.length > MOST_PLACES ? `等 ${String(spans.length)} 处` : ''
  const first = there.slice(0, MOST_PLACES)
  if (first.length > 0) {
    const numbers = first.map(({ start, count }) =>
      count === 1 ? String(start + 1) : `${String(start + 1)}–${String(start + count)}`,
    )
    return `第 ${numbers.join('、')} 行${more}`
  }
  const [at] = gone
  return at === undefined || at.start === 0
    ? `开头的几行${more}`
    : `第 ${String(at.start)} 行下面的几行${more}`
}

const takenOutWords = (gaps: readonly TakenOut[]): string =>
  gaps
    .map(({ after, count }) =>
      after === 0
        ? `开头的 ${String(count)} 行`
        : `第 ${String(after)} 行后面的 ${String(count)} 行`,
    )
    .join('、')

/** `改了第 4 行，删了第 1 行后面的 2 行`. Of many places the first ones are named, and how many there are. */
function placesWords(others: DraftNotes['others']): string {
  const places = others
    .flatMap(({ lines, takenOut }) => [
      ...lines.map(line => ({ at: line.start, line })),
      ...takenOut.map(gap => ({ at: gap.after, gap })),
    ])
    .toSorted((one, other) => one.at - other.at)
  const named = places.slice(0, MOST_PLACES)
  const lines = named.flatMap(place => ('line' in place ? [place.line] : []))
  const gaps = named.flatMap(place => ('gap' in place ? [place.gap] : []))
  const words = [
    ...(lines.length === 0 ? [] : [`改了${linesWords(lines)}`]),
    ...(gaps.length === 0 ? [] : [`删了${takenOutWords(gaps)}`]),
  ].join('，')
  return named.length === places.length ? words : `${words}，一共 ${String(places.length)} 处`
}

function othersWords({ others }: DraftNotes, state: FileDraft): string {
  const half = state.kind === 'clean' ? '' : '，不碰你这一处'
  const names = new Set(others.map(({ by }) => by))
  const [by] = names
  if (names.size !== 1 || by === null || by === undefined) return `这个文件刚被改了${half}`
  return `${by} 刚${placesWords(others)}${half}`
}

function overlapWords(overlaps: Overlaps): string {
  if (overlaps.kind === 'whole')
    return `${overlaps.by === null ? '这个文件也被改了' : `${overlaps.by} 也改了这个文件`}，两份里要选一份`
  const names = new Set(overlaps.places.map(({ by }) => by))
  const [by] = names
  const lines = linesWords(overlaps.places.map(({ draft }) => draft))
  const who = names.size === 1 && by !== null && by !== undefined
  return who ? `${by} 也改了${lines}，选好再存` : `${lines}也被改了，选好再存`
}

const saidWords = (said: Exclude<Said, { kind: 'saved' }>): string => {
  switch (said.kind) {
    case 'refused':
    case 'unavailable':
      return `没有存上：${sentence(said.reason)}`
    case 'not-read':
      return `没有存上：读不到现在的内容，${sentence(said.reason)}`
    case 'not-there':
      return '没有存上，可以再存一次'
    case 'not-caught-up':
      return '没有存上：别人刚改过，还没有读到改成了什么'
    case 'keeps-changing':
      return '这个文件一直在变，还没存上'
    case 'set-aside':
      return said.lines.length === 0
        ? '同一时刻别人也存了一份，还没有并进来'
        : `${linesWords(said.lines)}别人同一时刻也改了，他那一份没有丢`
  }
}

const otherWords = (other: OtherDraft): string | null => {
  switch (other.kind) {
    case 'none':
      return null
    case 'unreadable':
      return '这台设备上有一份没存的改动，是另一个版本的应用留下的，这里读不懂，留着没动'
    case 'here':
      return `这个文件搬到了 ${other.where}，那边已经有一份没存的改动。这一份还在这里`
    case 'there':
      return `在 ${other.where} 还有一份没存的改动`
    case 'put-there':
      return `已经存到 ${other.where}，那边还有一份没存的改动。这一份还在这里`
  }
}

/** The one thing to say of a file: what a person has to look at comes first. */
export function noteOf(
  { state, failure, other, elsewhere, isTypedElsewhere }: OpenedFile,
  { doubt }: Pick<SourceFacts, 'doubt'>,
  isEdited: boolean,
): FileNote | null {
  const say = (text: string, tone: NoteTone = 'neutral'): FileNote => ({ text, tone })
  if (elsewhere.failure !== null) return say(`没有另存成：${sentence(elsewhere.failure)}`, 'danger')
  if (other.kind === 'here') return say(otherWords(other) ?? '', 'caution')
  if (other.kind === 'put-there' && state.kind !== 'clean')
    return say(otherWords(other) ?? '', 'caution')
  if (state.isGone) return say('这个文件不在了，可能改了名', 'caution')
  if (isTypedElsewhere)
    return say('这个文件正在另一处改着，那边存上或关掉之后，这里就能改', 'caution')
  const { said, leftovers, lost, others } = state.notes
  const [first] = lost
  if (first !== undefined)
    return {
      text:
        first.kind === 'back' ? '你删掉的行又回来了' : `你存的${linesWords([first.saved])}被改掉了`,
      tone: 'caution',
      act: 'put-back',
      lost: first,
    }
  if (said?.kind === 'set-aside')
    return {
      text: `${state.kind === 'clean' ? '存上了，' : ''}${saidWords(said)}${leftovers.length === 0 ? '' : `；另外还放着 ${String(leftovers.length)} 份`}`,
      tone: 'caution',
      act: 'see-aside',
      asides: [{ aside: said.aside, name: '被盖掉的那一份' }, ...namedLeftovers(leftovers)],
    }
  if (state.kind === 'overlapping') {
    const { overlaps } = state
    const overlap = overlaps.kind === 'whole' ? overlaps.id : overlaps.places[0].id
    return { text: overlapWords(overlaps), tone: 'caution', act: 'see-overlap', overlap }
  }
  if (said !== null && said.kind !== 'saved')
    return say(saidWords(said), said.kind === 'refused' ? 'danger' : 'caution')
  if (state.kind === 'unsure' && state.step.kind === 'asking' && state.step.times > 0)
    return say('没有等到答复，还不知道存上没有，正在问')
  if (doubt !== undefined) return say(doubt)
  if (failure !== null) return say(`没有读到现在的内容：${sentence(failure)}。`)
  if (leftovers.length > 0)
    return {
      text: leftoverWords(leftovers),
      tone: 'neutral',
      act: 'see-aside',
      asides: namedLeftovers(leftovers),
    }
  if (isEdited && others.length > 0) return say(othersWords(state.notes, state), 'info')
  if (other.kind === 'unreadable')
    return { text: otherWords(other) ?? '', tone: 'neutral', act: 'give-up-unreadable' }
  const left = other.kind === 'put-there' ? null : otherWords(other)
  return left === null ? null : say(left)
}

/** What stands by the name: that it was saved, or that a draft is nowhere but here. */
export function statusOf(
  state: FileDraft,
  place: DraftPlace | undefined,
): Readonly<{ kind: 'saved' | 'only-here'; text: string }> | null {
  const { said, lost } = state.notes
  if (said?.kind === 'saved' && lost.length === 0)
    return { kind: 'saved', text: said.withOthers ? '存上了，两边的改动都在' : '存上了' }
  if (place === 'only-here' && state.kind !== 'clean')
    return { kind: 'only-here', text: '没存的改动只在这个窗口里' }
  return null
}
