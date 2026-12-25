import { basename } from 'node:path'
import type { FrameOf } from '@omne-harness/access-cordis-contract'
import type {
  PageQuestion,
  PersonInput,
  Point,
  QuestionAnswer,
  TabSight,
} from '@omne-harness/browser'
import type { TabHold } from '@omne-harness/browser-contract'
import type {
  BrowserAnswer,
  BrowserHoldView,
  BrowserInput,
  BrowserProtocol,
  BrowserQuestion,
} from '@omne-harness/browser-protocol'

export type SightFrame = FrameOf<BrowserProtocol['observations']['observe-tab']>

const SHARE = 10_000
const count = (value: number) => Math.max(0, Math.round(value))
const pointOf = ({ fx, fy }: Point) => ({ x: count(fx * SHARE), y: count(fy * SHARE) })
const placeOf = ({ x, y, width, height }: Record<'x' | 'y' | 'width' | 'height', number>) => ({
  x: count(x),
  y: count(y),
  width: count(width),
  height: count(height),
})

/** Whose hands a tab is in, without the token of a card. */
export const holdView = (hold: TabHold): BrowserHoldView =>
  hold.holder === 'agent'
    ? { holder: 'agent', locked: hold.locked }
    : { holder: 'person', locked: hold.locked, operating: hold.operating, why: hold.why }

function questionView(question: PageQuestion): BrowserQuestion {
  switch (question.kind) {
    case 'option': {
      const { chosen, ...rest } = question
      const place = placeOf(question.place)
      return chosen < 0 ? { ...rest, place } : { ...rest, place, chosen }
    }
    case 'value':
    case 'menu':
      return { ...question, place: placeOf(question.place) }
    default:
      return question
  }
}

/** One thing to see, as the protocol carries it. Of a file saved only its name leaves the machine. */
export function sightFrame(sight: TabSight): SightFrame {
  switch (sight.kind) {
    case 'held':
      return { kind: 'held', hold: holdView(sight.hold) }
    case 'face': {
      const { width, height, ...face } = sight.face
      return { kind: 'face', ...face, width: count(width), height: count(height) }
    }
    case 'agent':
      return { kind: 'agent', at: pointOf(sight), pressed: sight.pressed }
    case 'caret':
      return sight.place === null
        ? { kind: 'caret' }
        : { kind: 'caret', place: placeOf(sight.place) }
    case 'asked':
      return { kind: 'asked', ask: sight.ask, question: questionView(sight.question) }
    case 'saved':
      return { kind: 'saved', name: basename(sight.path), whole: sight.whole }
    case 'picture': {
      const { codec, ...picture } = sight.picture
      return codec === null
        ? { kind: 'picture', ...picture }
        : { kind: 'picture', codec, ...picture }
    }
    case 'closed':
      return { kind: 'failed', why: 'closed' }
    default:
      return sight
  }
}

const share = ({ x, y }: { readonly x: number; readonly y: number }): Point => ({
  fx: Math.min(1, x / SHARE),
  fy: Math.min(1, y / SHARE),
})

export function inputOf(input: BrowserInput): PersonInput {
  if (!('at' in input)) return input
  const { at, held } = input
  const where = { ...share(at), ...(held === undefined ? {} : { held }) }
  if (input.act === 'move') return { act: 'move', ...where }
  if (input.act === 'wheel') {
    const { up = 0, down = 0, left = 0, right = 0 } = input
    return { act: 'wheel', dx: right - left, dy: down - up, ...where }
  }
  return { act: input.act, button: input.button, clicks: input.clicks, ...where }
}

export function answerOf(answer: BrowserAnswer | undefined): QuestionAnswer | null {
  if (answer === undefined) return null
  const { option, ...rest } = answer
  return option === undefined ? rest : { ...rest, index: option }
}
