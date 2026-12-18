/** A structured diagnostic. It carries keys and reasons, never provider error text or secrets. */
export type RegistryDiagnostic = Readonly<{
  event:
    | 'receiptForOtherKey'
    | 'originalConflict'
    | 'contradictoryOriginal'
    | 'cleanupUnconfirmed'
    | 'providerThrew'
    | 'quotaUnavailable'
    | 'guardThrew'
  acquisition: string
  detail?: string
}>
