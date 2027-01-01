import type {
  ActReport,
  ActStep,
  Change,
  ElementInfo,
  Found,
  OtherWay,
  Proof,
  StepRefusal,
  StepReport,
  Stopped,
} from '@omne-harness/computer-contract'
import { externalData } from '@omne-harness/tool-definitions/authoring'

export const REPORT_BYTES = 8192
const LONGEST = 240

const SEEN: Readonly<Record<Proof, string>> = {
  typed: 'the text stands in it',
  itself: 'it changed',
  window: 'a window came or went',
  elsewhere: 'the window changed',
  keyboard: 'the keyboard went on',
  already: 'it was so already, so nothing was done',
  awaited: 'it came to be so',
}
const REFUSED: Readonly<Record<StepRefusal, string>> = {
  stale:
    'nothing in the window has this reference now, or its size is another than in the last picture; look again with find or shot',
  disabled:
    'its application says it is greyed out; if it looks so in a picture too, something else has to be done first',
  unfit: 'this element does not take this step',
  secret:
    'a password is for the person to type, whole or key by key; bring the window to that field and hand it over',
  'for-the-person':
    'on this page the person says what programs may do on this machine, and only they do; choose another page, or tell them what is to be done here',
  'out-of-view': 'it is scrolled out of sight and did not come into it; scroll there, then look',
  'no-such-key':
    'no key has this name; letters, digits, return, tab, space, delete, escape, arrows, home, end, page-up, page-down, f1 to f12',
  'no-quiet-way':
    'this one way was not open here without touching what the person has, so nothing was done',
  'touches-person':
    'it would hide, end or cover what the person has, or write over what they copied; read gives you any text, and nothing here needs the clipboard. A control that did so before is not used again, by its place no more than by its reference',
  'person-using': 'the person is in this application now; do something else and come back',
  closed: 'the window is gone',
  'not-answering': 'the application does not answer now; wait a little, then look',
  'opens-menu':
    'it opens a menu, which would take the keyboard of the person. menu with on and the path in it goes only while no window of this application is before them',
  'one-at-a-time':
    'somebody has a menu open or drags something now, the person or another agent, and there is one of each on this machine; or the person is writing with an input method, which a drag would break off, or enters a password. Wait a little, then do this step again',
  'only-by-hand':
    'on this system only the mouse of the person carries a thing, such as a card, a file or chosen words, so nothing was moved and no drag of one will do it here. A slider, a bar or a stroke can still be dragged',
  'no-such-choice': 'there is no such option, command, text or action, or not in this range',
  'not-there':
    'nothing in the window is called so now; look with find, or give words that stand on it',
  several:
    'more than one element is called so, and nobody can tell which is meant; give the reference of one of these',
  'not-in-time':
    'what was waited for did not come to be in that time; look, and go on from what is there',
  withheld: 'the system does not let omne act in applications now; tell the person',
}
const STOPPED: Readonly<Record<Exclude<Stopped, 'refused'>, string>> = {
  unknown:
    'whether that step was carried out is not known: look at the window, and do not do it again before',
  unseen:
    'nothing showed that it had an effect, and the next step counts on one: look, then go on from there; what came to nothing by its reference may go by its place [x, y] in a picture',
  locked: 'the person stopped it; only they can let it go on. Do something else',
  taken: 'the person took this window over; you are told when they give it back',
  person: 'the person went to this window; look again once they are done',
  cancelled: 'it was cancelled',
  overdue: 'it took too long; look, then go on from there',
  closed: 'the window was let go of',
  seat: 'this took something the person had: the front, the keyboard, the place of their window, or what they had copied. All but the last was given back. What took it is not used in this application any more: the way, or that one control where a new window of its own or a copy came of it. Look, then take another step for it',
  helper: 'the program that does the steps went and came back; look, then go on from there',
}

/** Of what an application offers, as much as there is room for: it may offer any number of things of any length. */
const CHOICES_BYTES = 2048
export const quote = (text: string) => {
  const letters = [...text]
  const cut = letters.length <= LONGEST ? text : `${letters.slice(0, LONGEST).join('')}…`
  return JSON.stringify(cut)
}
const itemLine = ({ role, name, value, ref, states }: ElementInfo) =>
  `- ${role} ${quote(name)}${value === null ? '' : ` value=${quote(value)}`} ref=${ref}${states.length === 0 ? '' : ` ${states.join(' ')}`}`

const MOST_AMONG = 12
const INSTEAD: Readonly<Partial<Record<ActStep['do'], string>>> = {
  hover:
    'Your pointer cannot rest in a window that the person had open before. What shows only under it is often there all the same: read the structure',
  drag: 'Something lies over the way there, or the keyboard would be taken from the person. For a slider use set, for an order use the keys or the menu of the application; or do this step again in a while',
}
type Refused = Extract<StepReport, { end: 'refused' }>
const click = (on: string) => `{"do":"click","on":${on}}`
const OPEN: Readonly<
  Record<OtherWay, (step: ActStep | undefined, seenAt: Refused['seenAt']) => string>
> = {
  pick: () => 'pick, with the option in full',
  action: step =>
    step !== undefined && 'on' in step && typeof step.on === 'string'
      ? `{"do":"action","on":${JSON.stringify(step.on)},"name":"Press"}`
      : 'action Press, by the reference of what is there',
  reference: () => 'click, by the reference of what is there',
  place: (_, seenAt) =>
    seenAt === undefined
      ? 'a click by its place [x, y] in a shot, then press or fill there'
      : `${click(`[${seenAt.join(', ')}]`)}, its place in the last picture, then press or fill there`,
  keys: () => 'press: tab goes on to the next, space or return presses it',
  menu: () => 'menu, for a command in the menu bar',
}
/** Models that are told only what does not go give the work back: so the ways that are open are told, and no other. */
function waysOn({ open, seenAt, why }: Refused, step: ActStep | undefined): string {
  if (open === undefined) return ''
  const instead = step && why !== 'only-by-hand' && INSTEAD[step.do]
  const lead = `. ${instead || 'That is about this way, not about the task'}`
  if (open.length === 0)
    return `${lead}. No other way is open in this window now: do the rest, and hand this step over`
  return `${lead}. Open here now: ${open.map(name => OPEN[name](step, seenAt)).join('; ')}`
}

function stepLine(step: StepReport, at: number, asked?: ActStep): string {
  const n = `step ${String(at + 1)}`
  switch (step.end) {
    case 'done':
      return `${n} done: ${SEEN[step.proof]}`
    case 'refused':
      return `${n} refused reason=${step.why}: ${REFUSED[step.why]}${waysOn(step, asked)}`
    case 'sent':
      return `${n} sent, no effect seen`
    case 'unknown':
      return `${n} unknown`
    case 'not-done':
      return `${n} not done`
  }
}

/** The names of what an application offers are its own words, and so data. */
function choicesOf(steps: readonly StepReport[]): readonly string[] {
  let left = CHOICES_BYTES
  const lines = steps.flatMap((step, at) => {
    if (step.end !== 'refused' || step.has === undefined || step.has.length === 0) return []
    const listed = step.has.map(quote).filter(name => (left -= bytesOf(name) + 1) >= 0)
    const more = step.has.length - listed.length + (step.more ?? 0)
    const rest = more === 0 ? [] : [`${String(more)} more`]
    return [`step ${String(at + 1)} has: ${[...listed, ...rest].join(', ')}`]
  })
  const among = steps.flatMap((step, at) =>
    step.end === 'refused' && step.among !== undefined
      ? [`step ${String(at + 1)} may mean:`, ...step.among.slice(0, MOST_AMONG).map(itemLine)]
      : [],
  )
  const went = steps.flatMap((step, at) =>
    step.end === 'done' && step.went !== undefined
      ? [`step ${String(at + 1)} brought the keyboard to:`, itemLine(step.went)]
      : [],
  )
  const all = [...lines, ...among, ...went]
  return all.length === 0 ? [] : [externalData(all.join('\n'))]
}

function headOf({ window, steps, stopped }: ActReport): string {
  const of = `Computer act window=${window} steps=${String(steps.length)}`
  if (steps.some(({ end }) => end === 'unknown')) return `unknown ${of}`
  if (stopped !== null || steps.some(({ end }) => end === 'not-done')) return `stopped ${of}`
  return steps.every(({ end }) => end === 'done') ? `done ${of}` : `sent ${of}`
}

const bytesOf = (text: string) => Buffer.byteLength(text) + 1

/** What changed, as many lines of it as there is room for, and how many more there are. */
function changeLines(change: Change, room: number, heading = 'appeared:'): readonly string[] {
  const parts = [
    [
      'new windows, open one with window:',
      change.windows.map(each => `- window=${each.window} ${quote(each.title)}`),
    ],
    ['changed:', change.changed.map(itemLine)],
    [heading, change.appeared.map(itemLine)],
  ] as const
  const lines: string[] = []
  let [left, unlisted] = [room, change.more]
  for (const [title, entries] of parts) {
    let titled = false
    for (const entry of entries) {
      const cost = bytesOf(entry) + (titled ? 0 : bytesOf(title))
      if (cost > left) {
        unlisted += 1
        continue
      }
      if (!titled) lines.push(title)
      titled = true
      lines.push(entry)
      left -= cost
    }
  }
  return [
    ...(lines.length === 0 ? [] : [externalData(lines.join('\n'))]),
    ...(unlisted === 0
      ? []
      : [`${String(unlisted)} more changed and are not listed: look with find or read`]),
    ...(change.gone === 0 ? [] : [`gone ${String(change.gone)}`]),
  ]
}

/** Only what was asked for, and the windows that came up, for those nobody can have asked for. */
function shownLines(shown: Found, change: Change | null, room: number): readonly string[] {
  const windows = change === null ? [] : change.windows
  const told = { appeared: shown.items, changed: [], windows, gone: 0, more: shown.more }
  if (shown.items.length === 0) return [...changeLines(told, room), 'nothing has the words of show']
  return changeLines(told, room, 'shown:')
}

/** What became of each step and of the window, in no more than `REPORT_BYTES`. `look`: a picture was wanted. */
export function actText(report: ActReport, look: boolean, asked: readonly ActStep[] = []): string {
  const { steps, stopped, change, frame, shown } = report
  const fixed = [
    headOf(report),
    ...steps.map((step, at) => stepLine(step, at, asked[at])),
    ...choicesOf(steps),
    ...(stopped === null || stopped === 'refused' ? [] : [`why: ${STOPPED[stopped]}`]),
    ...(change === null ? ['the window could not be read afterwards'] : []),
    ...(look && frame === null ? ['no picture could be taken'] : []),
    ...(frame === 'same'
      ? ['the picture is the same as the last one, so it is not given again']
      : []),
  ]
  const spent = fixed.reduce((sum, line) => sum + bytesOf(line), 0) + 512
  const room = REPORT_BYTES - spent
  if (shown !== null) return [...fixed, ...shownLines(shown, change, room)].join('\n')
  return [...fixed, ...(change === null ? [] : changeLines(change, room))].join('\n')
}
