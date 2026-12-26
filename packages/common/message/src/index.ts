export { LOG_MESSAGE_ROLES, judgeMessage, messageIdEquals, parseMessageId } from './message.ts'
export type {
  AssistantMessage,
  CompactionMessage,
  LogMessageRole,
  Message,
  MessageId,
  MessageIdParse,
  MessageIdParseError,
  MessageJudgment,
  MessageRejection,
  MessageRoleMap,
  SystemReminderMessage,
  ToolInternalMessage,
  ToolMessage,
  UserMessage,
} from './message.ts'
export { parseRecordEntryRef } from './compaction-shape.ts'
export type { CompactedRange, CompactionDerivation, RecordEntryRef } from './compaction-shape.ts'
export { judgeCompaction } from './compaction.ts'
export type {
  CompactionBase,
  CompactionContext,
  CompactionJudgment,
  CompactionRejection,
  CoveredEntry,
  PairingWitness,
} from './compaction.ts'
export { judgePart } from './parts.ts'
export { REPLAY_TAG_MAX_LENGTH, REPLAY_PREFIX_MAX_LENGTH, isReplayTag } from './reasoning.ts'
export type { ReasoningReplay, ReasoningStatePart } from './reasoning.ts'
export type {
  CallPart,
  IncompleteToolCallPart,
  MessageContentBlock,
  MessagePart,
  ToolCallPart,
  ToolPart,
  ToolResultOutcome,
  ToolResultPart,
  UnparsedToolCallPart,
} from './parts.ts'

export {
  behindHeader,
  MENTIONS_LAYER,
  ON_SCREEN_LAYER,
  originHeader,
  projectMessage,
} from './projection.ts'
