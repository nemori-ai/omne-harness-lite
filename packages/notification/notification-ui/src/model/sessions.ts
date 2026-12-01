/** The source of what agents write for people; the object of its events is the session of the agent that wrote. */
export const AGENT_POSTS_SOURCE = 'agent.posts'

export type NotificationSessionChoice = Readonly<{ session: string; label: string }>

export type NotificationSessionListing =
  | Readonly<{ kind: 'listed'; sessions: readonly NotificationSessionChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the assembly hands in for picking the agent a person subscribes to: the sessions of a tenant, as the session interface names them. */
export interface NotificationSessionPicker {
  list(tenant: string): Promise<NotificationSessionListing>
}
