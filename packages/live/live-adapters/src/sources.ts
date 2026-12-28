import { inputSourceName, type InputSourceDeclaration } from '@omne-harness/session-contract'

/** The sources of the inputs Live sends, between a session and the front of its call. */
export const LIVE_LEG = inputSourceName('live.leg')
export const LIVE_HEARD = inputSourceName('live.heard')
export const LIVE_ERRAND = inputSourceName('live.errand')
export const LIVE_LINE = inputSourceName('live.line')
export const LIVE_INTAKE = inputSourceName('live.intake')
export const LIVE_INTAKE_NOTE = inputSourceName('live.intake-note')

/** What may name originals goes through the processors before intake, which hold them for the session it goes to. */
export function liveSources(component: string): readonly InputSourceDeclaration[] {
  const accepts = { subject: 'system', component, screened: false } as const
  const screened = { ...accepts, screened: true } as const
  return [
    { name: LIVE_LEG, label: 'Call', accepts, wake: 'always' },
    { name: LIVE_HEARD, label: 'Said on a call', accepts, wake: 'as-requested', rides: true },
    { name: LIVE_ERRAND, label: 'Asked on a call', accepts: screened, wake: 'always' },
    { name: LIVE_LINE, label: 'Said in the session', accepts, wake: 'always' },
    {
      name: LIVE_INTAKE,
      label: 'Call input source',
      accepts: screened,
      wake: 'always',
    },
    { name: LIVE_INTAKE_NOTE, label: 'Call input source stopped', accepts, wake: 'never' },
  ]
}
