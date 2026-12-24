import type { GenerationGuide, GenerationNote } from '@omne-harness/model-contract'

/** The guides of a family by the route of each model, kept beside its records and out of their bytes. */
export type GenerationGuides = Readonly<Record<string, GenerationGuide>>

/** What a guide says is not known when only the ceiling of this host stands in for the length a maker does not give. */
export const NO_LENGTH =
  'How long a text may be: the 65,536 characters declared are a ceiling of this host, not a length the model is said to heed.'

export const measured = (on: string, says: string): GenerationNote => ({
  says,
  basis: { kind: 'measured', on },
})

export const documented =
  (at: string, on: string) =>
  (says: string): GenerationNote => ({ says, basis: { kind: 'documented', on, at } })
