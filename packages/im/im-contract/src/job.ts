import type { BriefShows } from './brief.ts'

export type Quoted = Readonly<{ by: string; text: string }>
export type JobState = 'opening' | 'working' | 'over'
export type JobCopy = 'held' | 'letting' | 'let'
export type JobPlace = 'none' | 'copy' | 'workspace'
export type NotBegun = 'refused' | 'no-answer' | 'no-copies' | 'no-room' | 'too-many'
/** Something a colleague wants made, that the person let be made: the conversation that makes it, and the talk it is for. `copy`: its own one of the workspace, where it is not made right there; held until the person lets it, and `letting` until the copy was told. */
export type Job = Readonly<{
  /** By the call that asked the person, so the same call starts it once. */
  id: string
  exchange: string
  session: string
  request: string
  wanted: string
  quoted: Quoted | null
  shows: BriefShows
  copy?: JobCopy
  state: JobState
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
  word: 'made' | 'unmade' | null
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

/** Whether something is made there that the person has not read: whoever answers from it could pass it on. Handed over once, or put away, it is theirs to have left there; in a copy of its own nobody sees it. */
export const isUnreadIn = (jobs: readonly Job[], shows: BriefShows | null): boolean =>
  shows !== null &&
  jobs.some(
    ({ state, given, copy, shows: { workspace } }) =>
      copy === undefined && state !== 'over' && given === 0 && workspace === shows.workspace,
  )
