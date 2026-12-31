import { fileURLToPath } from 'node:url'
import { createRetrievalEmbeddingFamily, createRetrievalRerankFamily } from '../../src/index.ts'

export const ROOT = fileURLToPath(new URL('../fixtures/records/', import.meta.url))
export const ACCOUNTING = { place: 'openrouter', costUnit: 'openrouter-credit' }
export const FAMILIES = [createRetrievalEmbeddingFamily(), createRetrievalRerankFamily()]
