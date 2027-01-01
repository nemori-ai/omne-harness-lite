import type { BriefShows } from './brief.ts'

export type Quoted = Readonly<{ by: string; text: string }>
export type JobState = 'opening' | 'working' | 'over'
/** Something a colleague wants made, that the person let be made: the conversation that makes it, and the talk it is for. */
export type Job = Readonly<{
  /** By the call that asked the person, so the same call starts it once. */
  id: string
  exchange: string
  session: string
  request: string
  wanted: string
  /** What the colleague wrote last when it was asked for; null: it could not be read. */
  quoted: Quoted | null
  shows: BriefShows
  state: JobState
  /** How often a result went from it to those who answer. */
  given: number
  /** Whether those who answer were told that nothing came of it so far. */
  told: boolean
  due: string | null
  at: string
  revision: number
}>

/** What the conversation that makes it is found to be at, or does. `rests`: nothing goes on in it, and nothing wakes it. */
export type JobEvent = 'opened' | 'refused' | 'going' | 'rests' | 'gone' | 'gives'
export type JobStep = Readonly<{
  next: Pick<Job, 'state' | 'given' | 'told'>
  /** What those who answer are told. */
  word: 'made' | 'unmade' | null
  /** Whether it is to be looked at again. */
  again: boolean
}>

/** The one table of a job. That nothing came of it is said once, and never after something did; something may still come later. */
export function jobStep({ state, given, told }: JobStep['next'], event: JobEvent): JobStep {
  const isOpen = state !== 'over'
  const isSilent = given === 0 && !told
  const stays = { next: { state, given, told }, word: null, again: false } as const
  const to = (next: JobState, again = false): JobStep => ({
    next: { state: next, given, told: told || isSilent },
    word: isSilent ? 'unmade' : null,
    again,
  })
  if (!isOpen) return stays
  switch (event) {
    case 'opened':
      return { ...stays, next: { state: 'working', given, told }, again: isSilent }
    case 'refused':
    case 'gone':
      return to('over')
    case 'going':
      return { ...stays, again: isSilent }
    case 'rests':
      return state === 'opening' ? { ...stays, again: true } : to('working')
    case 'gives':
      return { next: { state: 'working', given: given + 1, told }, word: 'made', again: false }
  }
}
