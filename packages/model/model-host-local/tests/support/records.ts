import type { LlmModelRequest } from '@omne-harness/model-contract'

export type RecordFixture = Readonly<{
  request: LlmModelRequest
  requestJson: unknown
  stream: string
}>
