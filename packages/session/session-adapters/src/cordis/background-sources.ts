import type { Context } from '@deepseek-ai/cordis'
import {
  inputSourceName,
  type DerivedAdmission,
  type DerivedInputKind,
  type InputSourceDeclaration,
  type InputSources,
  type IntakeSubject,
  type SessionDerivedInputs,
} from '@omne-harness/session-contract'
import {
  SessionDerivedInputsService,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'

export const BACKGROUND_CALLS_COMPONENT = 'session-background-calls'

const SESSION: IntakeSubject = Object.freeze({
  kind: 'system',
  component: BACKGROUND_CALLS_COMPONENT,
})
const FROM_SESSION = Object.freeze({
  subject: 'system',
  component: BACKGROUND_CALLS_COMPONENT,
  screened: false,
})

/** The outcome of a tool call in the background. It wakes unless a person stopped that call. */
export const BACKGROUND_OUTCOME_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.background-outcome'),
  label: 'Background call outcome',
  accepts: FROM_SESSION,
  wake: 'as-requested',
})

/** The reminder a person's stop of a call in the background leaves. It never wakes. */
export const BACKGROUND_STOP_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.background-stop'),
  label: 'Background call stop',
  accepts: FROM_SESSION,
  wake: 'never',
})

/** A live call a loop opened: its delegations, gaps and end wake an open Run; what it says as it goes never wakes. */
export const LIVE_CALL_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.live-call'),
  label: 'Live call',
  accepts: FROM_SESSION,
  wake: 'as-requested',
})

export const LIVE_TRACE_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.live-trace'),
  label: 'Live call trace',
  accepts: FROM_SESSION,
  wake: 'never',
})

export const COMPACTION_REQUEST_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.compaction'),
  label: 'Compaction requested',
  accepts: FROM_SESSION,
  wake: 'always',
})

/** The reminder of what others changed in files the session touched. */
export const WORKSPACE_CHANGES_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.workspace-changes'),
  label: 'Files changed by others',
  accepts: FROM_SESSION,
  wake: 'never',
})

export const GOES_ON_SOURCE: InputSourceDeclaration = Object.freeze({
  name: inputSourceName('session.goes-on'),
  label: 'Work that goes on',
  accepts: FROM_SESSION,
  wake: 'always',
})

const DECLARED: Readonly<Record<DerivedInputKind, InputSourceDeclaration>> = Object.freeze({
  'background-outcome': BACKGROUND_OUTCOME_SOURCE,
  'background-stop': BACKGROUND_STOP_SOURCE,
  'live-call': LIVE_CALL_SOURCE,
  'live-trace': LIVE_TRACE_SOURCE,
  'compaction-request': COMPACTION_REQUEST_SOURCE,
  'others-changed': WORKSPACE_CHANGES_SOURCE,
  'goes-on': GOES_ON_SOURCE,
})

/** The admission of a derived input is the declaration registered now, or null while it is not. What goes on after a handoff is Session's own: a handoff waits for nobody. */
export function createBackgroundDerivedInputs(
  sources: () => InputSources | undefined,
): SessionDerivedInputs {
  return Object.freeze({
    admission(kind: DerivedInputKind): DerivedAdmission | null {
      if (kind === 'goes-on') return { declaration: GOES_ON_SOURCE, subject: SESSION }
      const found = sources()?.official(DECLARED[kind].name)
      return found?.kind === 'registered'
        ? { declaration: found.declaration, subject: SESSION }
        : null
    },
  })
}

class BackgroundDerivedInputsProvider extends SessionDerivedInputsService {
  private readonly inputs: SessionDerivedInputs
  constructor(ctx: Context, inputs: SessionDerivedInputs) {
    super(ctx)
    this.inputs = inputs
  }
  admission(kind: DerivedInputKind): DerivedAdmission | null {
    return this.inputs.admission(kind)
  }
}

/** Registers the sources Session derives inputs from while the point is there, and provides their admissions. */
export function provideBackgroundSources(ctx: Context): void {
  new BackgroundDerivedInputsProvider(
    ctx,
    createBackgroundDerivedInputs(() => ctx.get(sessionInputSourcesKey)),
  )
  ctx.plugin({
    name: 'session-background-sources',
    inject: [sessionInputSourcesKey],
    apply(scope: Context) {
      scope.sessionInputSources.register(BACKGROUND_OUTCOME_SOURCE)
      scope.sessionInputSources.register(BACKGROUND_STOP_SOURCE)
      scope.sessionInputSources.register(LIVE_CALL_SOURCE)
      scope.sessionInputSources.register(LIVE_TRACE_SOURCE)
      scope.sessionInputSources.register(COMPACTION_REQUEST_SOURCE)
      scope.sessionInputSources.register(WORKSPACE_CHANGES_SOURCE)
      scope.sessionInputSources.register(GOES_ON_SOURCE)
    },
  })
}
