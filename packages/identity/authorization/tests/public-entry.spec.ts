import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/authorization')

it('publishes the authorization shapes: the decision, the system action decision with its matrix, the evidence, the permits and the reference pieces', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'noArguments',
      'GRANT_REF_TEXT_LIMIT',
      'PERMIT_ID_MAX_LENGTH',
      'RELEASE_ARGUMENTS_LIMIT',
      'RELEASE_OPTIONS',
      'SYSTEM_ACTION_MATRIX',
      'canonicalText',
      'decideAdmission',
      'carriedGrantOf',
      'decideRelease',
      'decideSystemAction',
      'decisionEvidence',
      'decodePermitId',
      'digestOf',
      'effectiveArgumentsOf',
      'grantLayerOf',
      'grantRefText',
      'isCarriedOn',
      'inMemoryPermitLedger',
      'parseGrantRef',
      'operationEquals',
      'referenceAdmissionCheck',
      'releaseCard',
      'referenceSystemActionAuthorization',
      'sessionGrantOf',
      'targetEquals',
    ].sort(),
  )
})
