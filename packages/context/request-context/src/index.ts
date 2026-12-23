export { createContextSourceRegistry } from './registry.ts'
export { DEFAULT_COMPACTION_POLICY, createDefaultCompactionPolicy } from './compaction-strategy.ts'
export type { DefaultCompactionOptions } from './compaction-strategy.ts'
export {
  DEFAULT_REPRESENTATION_CONFIG,
  createDefaultRepresentationPolicy,
} from './representation-strategy.ts'
export {
  DEFAULT_REWRITE_LINE,
  LEAST_SHARE_PERCENT,
  rewriteItems,
  rewriteLineOf,
  rewriteSettings,
} from './rewrite-settings.ts'
export type { DefaultRepresentationOptions } from './representation-strategy.ts'
