import type {
  GenerationOutput,
  GenerationParameterDeclaration,
  GenerationParameterName,
  GenerationRule,
} from '@omne-harness/model-contract'
import type { GenerationFixed, GenerationUsage, GenerationWireField } from '../family.ts'

/** What a generation record states beside its head: what it makes, how many, the parameters and their wire. */
export type GenerationRecordData = Readonly<{
  generation: Readonly<{
    output: GenerationOutput
    maxProducts: string
    /** How long the upstream may take once the request left, in milliseconds; absent, the deployment says. */
    deadlineMs?: string
    parameters: readonly GenerationParameterDeclaration[]
    rules?: readonly GenerationRule[]
    wire: Readonly<Partial<Record<GenerationParameterName, GenerationWireField>>>
    /** Fields the interface requires of every request, written as they are. */
    fixed?: GenerationFixed
    /** Where a queue reports what it billed; absent, no usage is reported. */
    usage?: GenerationUsage
    /** The model answers the images interface in one whole body; absent, it streams its events. */
    framing?: 'whole'
  }>
}>
