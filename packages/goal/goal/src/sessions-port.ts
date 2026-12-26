import type { Attendance, Wake } from '@omne-harness/goal-contract'
import type { WorkLine, WorkSession } from './lines-port.ts'
import type { PortRead } from './ports.ts'

/** The input that opened the round in progress: its words, and where the history stood at it. A round the work was handed on in goes on in the first round of the next session. */
export type Driven = Readonly<{ since: string; text: string }>
export type SessionFacts = Readonly<{
  attendance: Attendance
  moment: string
  drive: Driven | null
  where?: string | null
}>
/** What the person last said on the line in their own words, and where in its history that stands. */
export type Asked = Readonly<{ at: string; text: string }>
/** `implied`: the reminder is of the goal the session implies, which no person set and no tool reads. `left`: how many more checks may come no closer before the goal stops. */
export type WakeToSend = Omit<Wake, 'to'> &
  Readonly<{
    /** The session it is first sent to; from there it follows the work. */
    session: WorkSession
    rendered: string
    open: string
    implied: boolean
    left: number
    progress?: string | undefined
  }>
/** `refused`: the session the work is in takes no input any more. `unknown`: sent or not, nobody can tell. */
export type SendAnswer = 'sent' | 'refused' | 'unknown'

/** What a goal reads of the session its work is in now, and what it sends there. While that session is recorded and not created yet every read is `unavailable`. */
export interface GoalSessions {
  facts(tenant: string, work: WorkLine): Promise<PortRead<SessionFacts | null>>
  asked(tenant: string, work: WorkLine): Promise<PortRead<Asked | null>>
  wake(tenant: string, wake: WakeToSend): Promise<SendAnswer>
  running(tenant: string, work: WorkLine): Promise<PortRead<boolean>>
  begins(tenant: string, work: WorkLine): Promise<PortRead<boolean>>
}
