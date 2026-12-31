export const PARTICIPANT = 'long-run.persistence'
export const PROTOCOL = 'long-run-persistence/1'
export const HANDLER = 'long-run.books'
export const MIGRATION = { owner: PARTICIPANT, id: 'long-run-1' }
export const TABLES = ['lr_line', 'lr_ask', 'lr_landing', 'lr_op']
export const ROW_LIMIT = 20_000
/** How many of the latest operations of a line are still answered when they come again. */
export const OPERATIONS_KEPT = 200
