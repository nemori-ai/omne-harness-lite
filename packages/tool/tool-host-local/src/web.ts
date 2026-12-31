export { createWebAccess } from './web/access.ts'
export type { WebAccessOptions } from './web/access.ts'
export {
  fetchBytes,
  fetchPage,
  type BodyReader,
  type FetchedBytes,
  type WebFetchOptions,
} from './web/fetch.ts'
export { executeWebSearch, type WebSearchTransportOptions } from './web/search-transport.ts'
export type { WebSearchCodec, WebSearchInput, WebSearchRequest } from './web/search-codec.ts'
export {
  exaSearchCodec,
  exaSearchConfigurationSchema,
  type ExaSearchConfiguration,
} from './web/exa-codec.ts'
export {
  searxngSearchCodec,
  searxngSearchConfigurationSchema,
  type SearxngSearchConfiguration,
} from './web/searxng-codec.ts'

export { jinaSearchCodec, jinaSearchConfigurationSchema } from './web/jina-codec.ts'
export { deepseekSearchCodec, deepseekSearchConfigurationSchema } from './web/deepseek-codec.ts'
export {
  kimiBasicSearchCodec,
  kimiBasicSearchConfigurationSchema,
  kimiProSearchCodec,
  kimiProSearchConfigurationSchema,
} from './web/kimi-codec.ts'

export { executeBoundWebSearch, searchTargetFingerprint } from './web/search-position.ts'
export { readThrough, type PageService } from './web/page-service.ts'
