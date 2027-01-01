import type { Attendance, Broke, Wake } from '@omne-harness/goal-contract'
import type { PortRead } from './ports.ts'

/** The input that opened the round in progress: its words, and where the history stood at it. A round that goes on with a round that handed off is about the input of that one. */
export type Driven = Readonly<{ since: string; text: string }>
export type SessionFacts = Readonly<{
  attendance: Attendance
  moment: string
  drive: Driven | null
  where?: string | null
}>
/** What the person last said in their own words, and where in the history that stands. */
export type Asked = Readonly<{ at: string; text: string }>
/** `implied`: the reminder is of the goal the session implies, which no person set and no tool reads. `left`: how many more checks may come no closer before the goal stops. */
export type WakeToSend = Wake &
  Readonly<{
    session: string
    rendered: string
    open: string
    implied: boolean
    left: number
    progress?: string | undefined
  }>
/** `refused`: the session takes no input any more. `unknown`: sent or not, nobody can tell. */
export type SendAnswer = 'sent' | 'refused' | 'unknown'

/** What came after an execution of the session. `ending`: nothing yet, it is still going. `over`: it was the last one, and how it ended; `broke`: nothing but a person makes the next one go better, and this is why. `passed`: another one began, or somebody stopped it. */
export type AfterExecution =
  | Readonly<{ kind: 'ending' }>
  | Readonly<{ kind: 'over'; outcome: 'failed' | 'completed'; broke?: Broke }>
  | Readonly<{ kind: 'passed' }>

export type BrokenRound = Readonly<{ execution: string; broke?: Broke }>

/** What a goal reads of its session, and what it sends there. `running`: a round is going, or is to go on with one that handed off. `begins`: the round in progress is the first one after the work was handed on. */
export interface GoalSessions {
  facts(tenant: string, session: string): Promise<PortRead<SessionFacts | null>>
  asked(tenant: string, session: string): Promise<PortRead<Asked | null>>
  wake(tenant: string, wake: WakeToSend): Promise<SendAnswer>
  running(tenant: string, session: string): Promise<PortRead<boolean>>
  after(tenant: string, session: string, execution: string): Promise<PortRead<AfterExecution>>
  begins(tenant: string, session: string): Promise<PortRead<boolean>>
  brokenRound(tenant: string, session: string): Promise<PortRead<BrokenRound | null>>
}
