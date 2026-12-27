import { tenantCodec, tenantScope } from '@omne-harness/legal-identity'
import { defineEvent, type OwnedRef, type TelemetryPort } from '@omne-harness/telemetry-contract'
import type { LandingEnd, LandingFigures } from '@omne-harness/workspace-contract'

const COUNT = { kind: 'number', min: 0, max: Number.MAX_SAFE_INTEGER } as const
const WHY = [
  'none',
  'clashing',
  'markers-left',
  'brought-in',
  'check-failed',
  'unchecked',
  'settings-unreadable',
  'still-changing',
  'source-gone',
  'source-away',
  'copy-gone',
  'copy-away',
  'not-permitted',
  'other-branch',
  'under-way',
  'cannot-write',
  'copy-cannot-take',
  'no-room',
  'unsupported',
  'source-keeps-changing',
  'out-of-time',
  'given-up',
] as const

/** How a landing ended: numbers and kinds alone, and no path, name or text. */
export const landingEndedEvent = defineEvent({
  owner: 'workspace',
  name: 'omne.workspace.landing.ended',
  version: 1,
  level: 'info',
  schema: {
    end: { kind: 'enum', values: ['landed', 'sent-back', 'stopped', 'called-away'] },
    why: { kind: 'enum', values: WHY },
    timesSentBack: COUNT,
    files: { ...COUNT, optional: true },
    rounds: { ...COUNT, optional: true },
    checked: { kind: 'enum', values: ['passed', 'no-check', 'unchecked'], optional: true },
    untilRecordedMs: { ...COUNT, optional: true },
    writingMs: { ...COUNT, optional: true },
  },
})

function whyOf(end: LandingEnd): (typeof WHY)[number] {
  if (end.kind === 'sent-back') return end.rework.kind
  return end.kind === 'stopped' ? end.stop.kind : 'none'
}

export function tellLandingEnded(
  port: TelemetryPort | undefined,
  instance: OwnedRef,
  end: LandingEnd,
  { tenant, timesSentBack, written }: LandingFigures,
): void {
  const parsed = tenantCodec.parse(tenant)
  if (port === undefined) return
  if (!parsed.ok) return void port.discard(landingEndedEvent, 'invalid')
  port
    .bind({ scope: tenantScope(parsed.value), component: 'workspace', instance })
    .event(landingEndedEvent, { end: end.kind, why: whyOf(end), timesSentBack, ...written })
}
