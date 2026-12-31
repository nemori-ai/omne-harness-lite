export const PARTICIPANT = 'guardian.persistence'
export const PROTOCOL = 'guardian-persistence/1'
export const HANDLER = 'guardian.reviews'
export const MIGRATION = { owner: PARTICIPANT, id: 'guardian-1' }
export const TABLES = ['gd_reviews']
/** No question reaches further back than this. */
export const ROW_LIMIT = 100
