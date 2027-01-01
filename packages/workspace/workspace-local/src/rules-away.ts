export type RulesAwayOf = Readonly<{
  workspace: string
  /** An instance of it that is there now. */
  at: Readonly<{ instance: string; name: string; directory: string }> | null
}>

const SAYS =
  'The person said that the rules in these workspaces hold for all your work, and they are not attached here, so you do not see those rules. If this work is of a kind they may speak of, attach the workspace for reading only when you have a tool for that, and read its AGENTS.md first. If you cannot, say in your answer that you worked without them.'
const MOST = 5

export type RulesAwayTold = Readonly<{
  says: string
  workspaces: readonly Readonly<{
    workspace: string
    instance?: string
    name?: string
    directory?: string
    unavailable?: true
  }>[]
  more?: number
}>

/** What an agent is told of the workspaces whose rules hold everywhere and that its session does not have; null when there is none. */
export function rulesAwayTold(away: readonly RulesAwayOf[]): RulesAwayTold | null {
  if (away.length === 0) return null
  return {
    says: SAYS,
    workspaces: away
      .slice(0, MOST)
      .map(({ workspace, at }) =>
        at === null ? { workspace, unavailable: true as const } : { workspace, ...at },
      ),
    ...(away.length > MOST ? { more: away.length - MOST } : {}),
  }
}
