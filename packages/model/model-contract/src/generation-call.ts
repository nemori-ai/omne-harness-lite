import type { GenerationParameterName } from './profile.ts'
import type { Adoption } from './root.ts'

export const GENERATION_REPRESENTATION: Adoption = Object.freeze({
  owner: 'model-contract',
  name: 'generation-call',
  revision: '1',
  digest: '28ddeada0d871c3c55a3953653a803508d5976d59756db7fba9b08c64f47e84a',
})

/** One generation parameter a call gives: a name of the vocabulary and its value, as the profile declares it. */
export type GenerationParameter = Readonly<{
  name: GenerationParameterName
  value: string | boolean
}>
