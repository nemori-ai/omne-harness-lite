import { createHash } from 'node:crypto'
import { officialAssetRef, readBodyText } from '@omne-harness/assets'
import type { BroughtDefinition } from '@omne-harness/assets-cordis-contract/cordis'
import { CONVERTER_CATEGORY } from '@omne-harness/media-adapters'
import { OFFICE_TEXT_ENGINE } from '@omne-harness/office-files-engine'

/** The kinds of medium a converter is brought for, as a definition names them. */
export const OFFICE_KINDS = ['office-word', 'office-excel', 'office-powerpoint'] as const

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 4,
  maxItems: 16,
  maxMembers: 16,
  maxStringLength: 256,
  maxNumberLength: 20,
}

/** The converter of one kind: this engine, and as much of a file as is put before a model. */
export function officeConverter(
  kind: (typeof OFFICE_KINDS)[number],
  characters: number,
): BroughtDefinition {
  const text = JSON.stringify({
    kind,
    engine: OFFICE_TEXT_ENGINE,
    parameters: { characters },
    egress: { kind: 'in-process' },
  })
  const read = readBodyText(text, LIMITS)
  if (read.kind !== 'ok') throw new Error(`the converter ${kind} is not a document: ${read.kind}`)
  const version = createHash('sha256').update(text, 'utf8').digest('hex')
  const item = { asset: officialAssetRef(CONVERTER_CATEGORY, kind), version }
  return { name: kind, item, body: read.value }
}
