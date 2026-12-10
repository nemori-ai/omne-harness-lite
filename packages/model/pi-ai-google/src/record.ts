import type { RecordProvenance } from '@omne-harness/pi-ai-transport'
import type { ChatCompletionsRecord } from '@omne-harness/pi-ai-transport/chat-completions'
import type { ImageTokenRule, ProfileData } from '@omne-harness/pi-ai-transport/family-kit'
import type { TokenizerDefinition } from '@omne-harness/model-contract'

export type RuleNames = Readonly<{
  reasoning: 'gemini-signature/1'
  usage: 'google-usage/1'
  toolSchema: 'object-root/1'
  check: 'none/1'
}>

export type MeterData = Readonly<{
  representation: 'google-visible-json/1'
  text: 'o200k-proxy/1'
  coldRequestTokens: string
  image: ImageTokenRule
  tokenizer: TokenizerDefinition
}>

export type GoogleRecord = ChatCompletionsRecord &
  Readonly<{
    profile: ProfileData
    rules: RuleNames
    meter: MeterData
    provenance: RecordProvenance
  }>
