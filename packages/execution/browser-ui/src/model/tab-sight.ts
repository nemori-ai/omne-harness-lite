import type { BrowserHoldView, BrowserQuestion, BrowserSight } from '@omne-harness/browser-protocol'
import type { Told } from './answers.ts'

type Of<K extends BrowserSight['kind']> = Extract<BrowserSight, { kind: K }>
export type Picture = Of<'picture'>
export type Face = Omit<Of<'face'>, 'kind'>
export type Place = NonNullable<Of<'caret'>['place']>
export type Asked = Readonly<{ ask: number; question: BrowserQuestion }>

/** `away`: nobody is told what the page is now, so what is shown is not it. */
export type Link = 'reading' | 'live' | 'away' | 'closed' | 'refused'

/** One tab as whoever looks at it knows it. */
export type TabSightState = Readonly<{
  link: Link
  hold: BrowserHoldView | null
  face: Face | null
  agent: Omit<Of<'agent'>, 'kind'> | null
  cursor: string
  caret: Place | null
  asked: Asked | null
  notice: Told | null
}>

export const NOTHING_SEEN: TabSightState = {
  link: 'reading',
  hold: null,
  face: null,
  agent: null,
  cursor: 'default',
  caret: null,
  asked: null,
  notice: null,
}

/** The person has their hands in the page: anything else they do to it does nothing. */
export const operates = (hold: BrowserHoldView | null): boolean =>
  hold?.holder === 'person' && hold.operating && !hold.locked

const savedNotice = ({ name, whole }: Of<'saved'>): Told =>
  whole
    ? { kind: 'said', text: `已存到下载：${name}` }
    : { kind: 'refused', text: `「${name}」没有下载完，没有留下。` }

/** What is known after one more thing was seen. A picture changes nothing here: it is drawn, not kept. */
export function seen(state: TabSightState, sight: BrowserSight): TabSightState {
  switch (sight.kind) {
    case 'held':
      return {
        ...state,
        hold: sight.hold,
        ...(operates(sight.hold) ? { agent: null } : { asked: null, caret: null }),
      }
    case 'face': {
      const { kind: _kind, ...face } = sight
      const went = state.face !== null && state.face.url !== face.url
      return { ...state, face, ...(went ? { notice: null } : {}) }
    }
    case 'agent': {
      const { kind: _kind, ...agent } = sight
      return { ...state, agent }
    }
    case 'cursor':
      return { ...state, cursor: sight.cursor }
    case 'caret':
      return { ...state, caret: sight.place ?? null }
    case 'asked':
      return { ...state, asked: { ask: sight.ask, question: sight.question } }
    case 'settled':
      return state.asked?.ask === sight.ask ? { ...state, asked: null } : state
    case 'saved':
      return { ...state, notice: savedNotice(sight) }
    case 'failed':
      return { ...state, notice: { kind: 'refused', text: `打不开这一页：${sight.why}` } }
    case 'copied':
    case 'picture':
      return state
  }
}
