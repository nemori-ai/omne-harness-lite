import type { PermissionUpperBound } from '@omne-harness/permissions'
import type { LoopExtensionDeclaration } from './extensions.ts'
import type { DefaultModel, Inheritance } from './inheritance.ts'

export const ATTRIBUTE_ITEMS = [
  'first_token_wait_limit',
  'post_first_token_stall_limit',
  'model',
] as const

export type AttributeItem = (typeof ATTRIBUTE_ITEMS)[number]

export type CapabilityRef = {
  readonly category: string
  readonly name: string
}

export type AssetReference = {
  readonly capability: CapabilityRef
  readonly resident?: boolean
  /** Where the capability is not there at an adoption, or cannot be read, the session goes without it and the reason is kept. */
  readonly optional?: boolean
}

export type AttributeDeclaration = {
  readonly item: AttributeItem
}

export type InstructionSection = {
  readonly id: string
  readonly text: string
  /** The first-level headings of the text whose parts a call leaves out: how work is done, for the sessions it hands work to. */
  readonly notInCalls?: readonly string[]
}

export const INSTRUCTION_LIMITS = Object.freeze({
  maxSections: 32,
  maxSectionBytes: 10_000,
  idPattern: /^[a-z][a-z0-9-]{0,63}$/u,
})

export const AGENT_TYPES = ['master', 'non-master'] as const
export type AgentType = (typeof AGENT_TYPES)[number]

export const MAX_DEFINITION_EXTENSIONS = 16

export const SUMMARY_LIMITS = Object.freeze({ maxBytes: 1000 })

export function summaryProblem(summary: string): string | undefined {
  if (summary.trim() === '') return 'summary: says nothing'
  const bytes = new TextEncoder().encode(summary).byteLength
  return bytes > SUMMARY_LIMITS.maxBytes
    ? `summary: ${bytes} UTF-8 bytes exceed ${SUMMARY_LIMITS.maxBytes}`
    : undefined
}

export type AgentDefinition = {
  readonly category: 'AgentDefinition'
  readonly name: string
  readonly type: AgentType
  /** What this agent is fit for, written for the model that chooses whom to hand work to. */
  readonly summary: string
  readonly references: readonly AssetReference[]
  readonly attributes: readonly AttributeDeclaration[]
  readonly instructions?: readonly InstructionSection[]
  readonly permissionBounds?: readonly PermissionUpperBound[]
  /** The loop a session of this definition runs when it selects none; the official loop when not written. */
  readonly defaultLoop?: string
  /** The loops a session of this definition may run; not written, any loop that fits. */
  readonly allowedLoops?: readonly string[]
  readonly defaultModel?: DefaultModel
  readonly inherit?: Inheritance
  readonly extensions?: readonly LoopExtensionDeclaration[]
}

export type AgentDefinitionListing = Readonly<{ name: string; type: AgentType; summary: string }>

/** What the catalog of definitions says about one definition: its name, its type, its summary. */
export function definitionListing(definition: AgentDefinition): AgentDefinitionListing {
  return Object.freeze({
    name: definition.name,
    type: definition.type,
    summary: definition.summary,
  })
}

export function attributeItem(text: string | undefined): AttributeItem | undefined {
  return ATTRIBUTE_ITEMS.find(allowed => allowed === text)
}
