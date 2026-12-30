export type { Confined, Confinement, Proof, SandboxBackend } from './backend.ts'
export type { SandboxMachine } from './confining.ts'
export { createListeningReader } from './macos-seatbelt/listening.ts'
export { createSeatbeltBackend, type SeatbeltOptions } from './macos-seatbelt/backend.ts'
export { isOwnProcess } from './own-processes.ts'
export { installedPlaces, secretPlaces } from './places.ts'
export {
  createSandboxProvider,
  SANDBOX_CLAIMS,
  SANDBOX_PROVIDER,
  type SandboxProviderInput,
} from './provider.ts'
export type { KeepRecord, RecordedFor } from './sandboxes.ts'
export { areaOf, confinementRulesOf } from './rules.ts'
export type { Area, HiddenPlace, Rules, RulesInput, Treatment } from './rules.ts'
