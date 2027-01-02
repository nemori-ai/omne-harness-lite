export type RulesAwayOf = Readonly<{
  workspace: string
  /** An instance of it that is there now. */
  at: Readonly<{ instance: string; name: string; directory: string }> | null
}>

const SAYS =
  'The person said that the rules in these workspaces hold for all your work, and they are not attached here, so you do not see those rules. If this work is of a kind they may speak of, first add the workspace beside what is attached, for reading only, with DRB adjust: the member to add is given. Do not switch to it, which would take you from where you work. Then read its AGENTS.md and the one in the directory of the matter. If you cannot, say in your answer that you worked without them.'
const MOST = 5

/** As the DRB tool takes a member to add. */
type ReadingMember = Readonly<{
  ref: Readonly<{
    kind: 'workspace'
    identity: string
    scope: Readonly<{ instance: string; readonly: true }>
  }>
  role: Readonly<{ name: string; purpose: string }>
}>

export type RulesAwayTold = Readonly<{
  says: string
  workspaces: readonly (
    | Readonly<{ name: string; directory: string; member: ReadingMember }>
    | Readonly<{ workspace: string; unavailable: true }>
  )[]
  more?: number
}>

const readingMember = (
  workspace: string,
  { instance, name }: Readonly<{ instance: string; name: string }>,
): ReadingMember => ({
  ref: { kind: 'workspace', identity: workspace, scope: { instance, readonly: true } },
  role: { name, purpose: 'rules that hold for all work' },
})

/** What an agent is told of the workspaces whose rules hold everywhere and that its session does not have; null when there is none. */
export function rulesAwayTold(away: readonly RulesAwayOf[]): RulesAwayTold | null {
  if (away.length === 0) return null
  return {
    says: SAYS,
    workspaces: away
      .slice(0, MOST)
      .map(({ workspace, at }) =>
        at === null
          ? { workspace, unavailable: true }
          : { name: at.name, directory: at.directory, member: readingMember(workspace, at) },
      ),
    ...(away.length > MOST ? { more: away.length - MOST } : {}),
  }
}
