export { createLegHandshake, legHandshake, legOfHandshake, type LegCalls } from './handshake.ts'
export {
  createLegInputFate,
  createLegSessionInput,
  LEG_INPUT_TEXT,
  LIVE_LEG_SOURCE,
  LIVE_LOOP,
  loginEntryEvidence,
  type LegCaller,
  type LegFatePorts,
  type LegLoopCheck,
  type LegSessionPorts,
} from './session-input.ts'
export { NO_LIVE_MODEL } from '@omne-harness/live-contract'
export {
  createIntakeSessionPort,
  LIVE_INTAKE,
  LIVE_INTAKE_NOTE,
  liveIntakeSources,
  stoppedText,
  type IntakeSessionPorts,
} from './intake-input.ts'
