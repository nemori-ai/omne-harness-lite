export {
  answerExtensions,
  askExtensions,
  createExtensionsAuthor,
  extensionsExecutor,
  extensionsToolModule,
} from './author.ts'
export type { ExtensionsReading } from './author.ts'
export { heldPackage } from './commands.ts'
export type { HeldPackage } from './commands.ts'
export { attachExtensionsSource, attachReleaseSource, extensionsSourceOf } from './port.ts'
export type {
  ExtensionsCallSource,
  ExtensionsFaces,
  HeldSetting,
  HeldSettings,
  KeptAmount,
  KeptCleared,
  KeptData,
  Placed,
  PluginStock,
  SettingPresence,
  SettingWritten,
  StockedPlugin,
  StockInstalled,
} from './port.ts'
export {
  extensionsAdoption,
  extensionsCommandNames,
  extensionsContract,
  extensionsParameterCodec,
} from './protocol.ts'
export type { ExtensionsArguments, ExtensionsCommandName } from './protocol.ts'
