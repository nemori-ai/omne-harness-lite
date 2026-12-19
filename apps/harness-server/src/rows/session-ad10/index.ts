import { SessionEvidenceBridgeProvider } from '@omne-harness/session-adapters/cordis'
import {
  sessionAdoptionSourceKey,
  sessionEvidenceKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { defineRow } from '../../row.ts'

export const sessionAd10Row = defineRow({
  row: 'session-ad10',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionEvidenceKey],
    injects: [sessionAdoptionSourceKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: SessionEvidenceBridgeProvider,
})
