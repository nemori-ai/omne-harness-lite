import type { HeardBatch } from '@omne-harness/handover'
import type { Point } from './backend.ts'

export type PageFace = Readonly<{
  url: string
  title: string
  loading: boolean
  back: boolean
  forward: boolean
  width: number
  height: number
}>

export type PagePlace = Readonly<{ x: number; y: number; width: number; height: number }>

/** The next picture of a page being watched; the numbers rise for as long as the page is open. One with a codec stands on its own; any other needs the one before it. */
export type LivePicture = Readonly<{
  number: number
  codec: string | null
  width: number
  height: number
  bytes: Uint8Array
}>

export type PageQuestion =
  | Readonly<{ kind: 'alert' | 'confirm' | 'prompt'; message: string; given: string }>
  | Readonly<{ kind: 'leave' }>
  | Readonly<{
      kind: 'option'
      place: PagePlace
      options: readonly Readonly<{ label: string; disabled: boolean }>[]
      chosen: number
    }>
  | Readonly<{
      kind: 'value'
      place: PagePlace
      type: string
      value: string
      min: string
      max: string
      step: string
    }>
  | Readonly<{
      kind: 'menu'
      place: PagePlace
      text: string
      edits: boolean
      link?: string
      image?: string
    }>
  | Readonly<{ kind: 'files'; several: boolean; directories: boolean }>
  | Readonly<{ kind: 'download'; name: string; bytes: number; url: string }>

/** What the person says to it; no answer at all is a no. */
export type QuestionAnswer = Readonly<{
  text?: string
  index?: number
  value?: string
  files?: number
  save?: boolean
}>

export type FilePart = Readonly<{
  ask: number
  file: number
  name: string
  part: number
  bytes: Uint8Array
}>
export type FileTaken = 'taken' | 'not-in-order' | 'too-large'

export type AskedQuestion = Readonly<{ ask: number; question: PageQuestion }>

export type PageNews =
  | Readonly<{ kind: 'face'; face: PageFace }>
  | Readonly<{ kind: 'agent'; pressed: boolean } & Point>
  | Readonly<{ kind: 'cursor'; cursor: string }>
  | Readonly<{ kind: 'caret'; place: PagePlace | null }>
  | Readonly<{ kind: 'asked' } & AskedQuestion>
  | Readonly<{ kind: 'settled'; ask: number }>
  | Readonly<{ kind: 'copied'; text: string }>
  | Readonly<{ kind: 'saved'; path: string; whole: boolean }>
  | Readonly<{ kind: 'failed'; why: string }>
  | Readonly<{ kind: 'closed' }>
  | Readonly<{ kind: 'picture'; picture: LivePicture }>

export type HeldKey = 'Shift' | 'Control' | 'Alt' | 'Meta'

/** Input of the person. A point is a share of the view, so it means the same whatever size they see. */
export type PersonInput =
  | Readonly<{ act: 'move'; held?: readonly HeldKey[] } & Point>
  | Readonly<
      {
        act: 'down' | 'up'
        button: 'left' | 'right'
        clicks: number
        held?: readonly HeldKey[]
      } & Point
    >
  | Readonly<{ act: 'wheel'; dx: number; dy: number; held?: readonly HeldKey[] } & Point>
  | Readonly<{ act: 'key'; key: string }>
  | Readonly<{ act: 'text' | 'compose' | 'paste'; text: string }>
  | Readonly<{ act: 'visit'; url: string }>
  | Readonly<{ act: 'back' | 'forward' | 'reload' | 'stop' }>

/** What the person did since the last time, sent again under the same number when nobody knows whether it arrived. */
export type PersonBatch = HeardBatch & Readonly<{ inputs: readonly PersonInput[] }>

export type PageSize = Readonly<{ width: number; height: number }>

/** The side of a page the person is at. None of it passes the gate of the agent. */
export interface PersonPage {
  onNews(listener: (news: PageNews) => void): void
  watch(width: number): Promise<void>
  unwatch(): Promise<void>
  /** This picture and those before it were taken; so many at most are under way. */
  seen(picture: number): void
  attend(attended: boolean): Promise<void>
  use(inputs: readonly PersonInput[]): Promise<void>
  resize(size: PageSize): Promise<void>
  handFile(part: FilePart): Promise<FileTaken>
  answer(ask: number, answer: QuestionAnswer | null): Promise<void>
}
