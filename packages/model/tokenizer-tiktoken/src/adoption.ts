import { ranksDigest, resourceDigest, ResourceShapeError } from './digest.ts'
import { installedEngineVersion } from './engine-version.ts'
import type { TiktokenResources } from './resources.ts'

/** Why the resources may not be adopted, or nothing: the checks made before an engine is built from them. */
export function adoptionProblem(resources: TiktokenResources): string | undefined {
  try {
    const { implementation, vocabulary, configuration } = resources.definition
    const engine = installedEngineVersion()
    if ('failure' in engine) return engine.failure
    if (implementation.revision !== engine.ok)
      return `implementation revision ${implementation.revision} is not the installed js-tiktoken ${engine.ok}`
    if (vocabulary.digest !== ranksDigest(resources.ranks))
      return 'vocabulary digest does not match the SHA-256 of the canonical JSON of the ranks'
    if (configuration.digest !== resourceDigest(resources.specialTokens))
      return 'configuration digest does not match the SHA-256 of the canonical JSON of the special tokens'
    return undefined
  } catch (error) {
    if (error instanceof ResourceShapeError) return error.message
    throw error
  }
}
