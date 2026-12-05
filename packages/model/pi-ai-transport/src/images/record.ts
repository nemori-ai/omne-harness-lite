import type {
  GenerationOutput,
  GenerationParameterDeclaration,
  GenerationParameterName,
} from '@omne-harness/model-contract'
import type { GenerationUsage, GenerationWireField } from '../family.ts'

/** What a generation record states beside its head: what it makes, how many, the parameters and their wire. */
export type GenerationRecordData = Readonly<{
  generation: Readonly<{
    output: GenerationOutput
    maxProducts: string
    parameters: readonly GenerationParameterDeclaration[]
    wire: Readonly<Partial<Record<GenerationParameterName, GenerationWireField>>>
    /** Fields the interface requires of every request, written as they are. */
    fixed?: Readonly<Record<string, string | number | boolean>>
    /** Where a queue reports what it billed; absent, no usage is reported. */
    usage?: GenerationUsage
    /** The model answers the images interface in one whole body; absent, it streams its events. */
    framing?: 'whole'
  }>
}>
