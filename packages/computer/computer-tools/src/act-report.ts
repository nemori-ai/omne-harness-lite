import type {
  ActReport,
  Change,
  ElementInfo,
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
}
const REFUSED: Readonly<Record<StepRefusal, string>> = {
  stale: 'nothing in the window has this reference now; look again with find',
  disabled: 'it is greyed out now; something else has to be done first',
  unfit: 'text cannot be written there; a password is for the person to type, whole or key by key',
  'no-such-key':
    'no key has this name; letters, digits, return, tab, space, delete, escape, arrows, home, end, page-up, page-down, f1 to f12',
  'no-quiet-way':
    'the window did not take the keyboard inside its own application, so nothing was typed; try a click on an element instead',
  'person-using': 'the person is in this application now; do something else and come back',
  closed: 'the window is gone',
  'not-answering': 'the application does not answer now; wait a little, then look',
  withheld: 'the system does not let omne act in applications now; tell the person',
}
const STOPPED: Readonly<Record<Exclude<Stopped, 'refused'>, string>> = {
  unknown:
    'whether that step was carried out is not known: look at the window, and do not do it again before',
  unseen:
    'nothing showed that it had an effect, and the next step counts on one: look, then go on from there',
  locked: 'the person stopped it; only they can let it go on. Do something else',
  person: 'the person went to this window; look again once they are done',
  cancelled: 'it was cancelled',
  overdue: 'it took too long; look, then go on from there',
  closed: 'the window was let go of',
  helper: 'the program that does the steps went and came back; look, then go on from there',
}

export const quote = (text: string) => {
  const letters = [...text]
  const cut = letters.length <= LONGEST ? text : `${letters.slice(0, LONGEST).join('')}…`
  return JSON.stringify(cut)
}
const itemLine = ({ role, name, value, ref, states }: ElementInfo) =>
  `- ${role} ${quote(name)}${value === null ? '' : ` value=${quote(value)}`} ref=${ref}${states.length === 0 ? '' : ` ${states.join(' ')}`}`

function stepLine(step: StepReport, at: number): string {
  const n = `step ${String(at + 1)}`
  switch (step.end) {
    case 'done':
      return `${n} done: ${SEEN[step.proof]}`
    case 'refused':
      return `${n} refused reason=${step.why}: ${REFUSED[step.why]}`
    case 'sent':
      return `${n} sent, no effect seen`
    case 'unknown':
      return `${n} unknown`
    case 'not-done':
      return `${n} not done`
  }
}

function headOf({ window, steps, stopped }: ActReport): string {
  const of = `Computer act window=${window} steps=${String(steps.length)}`
  if (steps.some(({ end }) => end === 'unknown')) return `unknown ${of}`
  if (stopped !== null || steps.some(({ end }) => end === 'not-done')) return `stopped ${of}`
  return steps.every(({ end }) => end === 'done') ? `done ${of}` : `sent ${of}`
}

const bytesOf = (text: string) => Buffer.byteLength(text) + 1

/** What changed, as many lines of it as there is room for, and how many more there are. */
function changeLines(change: Change, room: number): readonly string[] {
  const parts = [
    [
      'new windows, open one with window:',
      change.windows.map(each => `- window=${each.window} ${quote(each.title)}`),
    ],
    ['changed:', change.changed.map(itemLine)],
    ['appeared:', change.appeared.map(itemLine)],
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

/** What became of each step and of the window, in no more than `REPORT_BYTES`. `look`: a picture was wanted. */
export function actText(report: ActReport, look: boolean): string {
  const { steps, stopped, change, frame } = report
  const fixed = [
    headOf(report),
    ...steps.map(stepLine),
    ...(stopped === null || stopped === 'refused' ? [] : [`why: ${STOPPED[stopped]}`]),
    ...(change === null ? ['the window could not be read afterwards'] : []),
    ...(look && frame === null ? ['no picture could be taken'] : []),
  ]
  const spent = fixed.reduce((sum, line) => sum + bytesOf(line), 0) + 512
  return [...fixed, ...(change === null ? [] : changeLines(change, REPORT_BYTES - spent))].join(
    '\n',
  )
}
