export { decodeCursor, encodeCursor, type SearchCursor } from './cursor.ts'
export {
  buildCorpus,
  rank,
  type Corpus,
  type RankingParameters,
  type SearchDocument,
} from './rank.ts'
export { tokenize } from './tokenize.ts'
export { foldName, nameMatching, nameTerms, type NameMatched } from './name-matching.ts'
