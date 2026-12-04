import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { FAL_OWNER, FAL_RECORDS } from './records.ts'

/** The fal.ai family: every record is served on the queue interface of the fal provider. */
export function createFalFamily(): PiFamily<PiGenerationBinding> {
  return defineGenerationFamily({ owner: FAL_OWNER, endpoint: 'queue', records: FAL_RECORDS })
}

/** The official generation profiles of the fal.ai models. */
export function officialFalProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return officialGenerationProfilesOf(FAL_OWNER, FAL_RECORDS, input)
}
