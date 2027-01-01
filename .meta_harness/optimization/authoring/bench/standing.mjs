// What one result of a run counts as. An author outside is judged twice: when it is done, and again after the agent of
// this omne did what was left for the person; what that agent changed of the author's work is no work of the author.
/** Made by its author, with what the author left for the person done for them. */
export const passed = row =>
  row.environment === undefined && row.check?.pass === true && row.handed?.remade !== true

/** Made by its author with nothing left to do. */
export const passedAlone = row => row.alone === undefined && passed(row)

/** What the author asked of its model: an author outside tells its tokens in a place of their own. */
export const tokensOf = row => ({
  input: row.outside?.tokens?.input ?? row.input ?? 0,
  cached: row.outside?.tokens?.cached ?? row.cached ?? 0,
  output: row.outside?.tokens?.output ?? row.output ?? 0,
})
