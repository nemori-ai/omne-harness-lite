export { answerText, createSwitchWorkspaceAuthor, switchWorkspaceToolModule } from './author.ts'
export {
  attachWorkspaceSwitch,
  workspaceSwitchOf,
  type BoundWorkspaceSwitch,
  type SwitchAnswer,
  type SwitchTarget,
} from './port.ts'
export { switchAdoption, switchContract, switchParameterCodec } from './protocol.ts'
export {
  attachConventions,
  conventionsOf,
  type BoundConventions,
  type ClearAnswer,
  type ConventionStands,
  type ConventionStop,
  type SetAnswer,
} from './conventions-port.ts'
export { createWorkspaceAuthor, workspaceToolModule } from './workspace-author.ts'
