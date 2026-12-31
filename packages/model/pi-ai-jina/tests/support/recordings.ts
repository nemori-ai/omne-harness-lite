import { fileURLToPath } from 'node:url'
import { createJinaEmbeddingFamily, createJinaRerankFamily } from '../../src/index.ts'

export const ROOT = fileURLToPath(new URL('../fixtures/records/', import.meta.url))
export const ACCOUNTING = { place: 'jina', costUnit: 'usd' }
export const FAMILIES = [createJinaEmbeddingFamily(), createJinaRerankFamily()]
