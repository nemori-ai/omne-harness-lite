import { z } from 'zod'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from '../session-storage/composite.ts'
import { storageCatalog } from '../storage/catalog.ts'
import { COMBINATION_VERSION } from './combination-version.ts'

export { COMBINATION_VERSION }

// What a row that commits under the session domain combination is configured with: the version
// alone. The manifest digest has one source, the storage catalog of the running code.
export const combinationConfig = z.strictObject({ combinationVersion: z.string().min(1) })
export type CombinationConfig = z.output<typeof combinationConfig>

export type AgentJournalCombination = Readonly<{
  combinationVersion: string
  manifestDigest: string
}>

export function agentJournalCombination(
  combinationVersion: string = COMBINATION_VERSION,
): AgentJournalCombination {
  const manifest = compositeManifestDigest(storageCatalog(), SESSION_DOMAIN_PARTICIPANTS)
  if (manifest.kind === 'invalid')
    throw new Error(`session storage composite is not registrable: ${manifest.diagnostic}`)
  return { combinationVersion, manifestDigest: manifest.digest }
}
