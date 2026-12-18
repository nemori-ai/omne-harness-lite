import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import type { HostFileDiagnostic } from '../host-file-batch.ts'
import { reject } from '../host-paths.ts'

export type Diagnose = ((diagnostic: HostFileDiagnostic) => void) | undefined

/** A refusal for what the host lacks, told to the diagnostics with its source and request first. */
export function lacking(
  diagnose: Diagnose,
  source: Extract<HostFileDiagnostic, { kind: 'filesUnavailable' }>['source'],
  operation: string,
  requestId: string,
): FacilityResult<never> {
  try {
    diagnose?.({ kind: 'filesUnavailable', source, operation, requestId })
  } catch {}
  return reject(requestId, 'unavailable')
}
