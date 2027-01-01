import type { RunId, SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import type { DrivenFailure } from './failure-facts.ts'

export type SessionDiagnostic = Readonly<{
  owner: 'S1' | 'C2'
  step:
    | 'read'
    | 'startRun'
    | 'replay'
    | 'invoke'
    | 'submit'
    | 'receive'
    | 'finishRun'
    | 'freeze'
    | 'inspect'
    | 'detach'
    | 'claim'
    | 'resume'
    | 'close'
    | 'resolve'
    | 'control'
    | 'task'
    | 'release'
  tenant: WorkSnapshot['tenant']
  session: SessionId
  run: RunId | null
  reason: string
  detail: string
  /** The failure behind it, when there is one: what may leave the process is taken from here, never from `detail`. */
  failure?: DrivenFailure
}>

// Called synchronously; a throw changes nothing. It must not call back into the instance.
export type SessionDiagnose = (diagnostic: SessionDiagnostic) => void
