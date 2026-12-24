import { type Context, Service } from '@deepseek-ai/cordis'
import type { SessionListChanges } from '@omne-harness/session-access'

type Listener = Parameters<SessionListChanges['subscribe']>[1]

/** Tells who watches a tenant's list of sessions that it changed; it says nothing of what changed. */
export class SessionListChangesService extends Service implements SessionListChanges {
  static readonly provide = 'sessionListChanges'
  private readonly watching = new Map<string, Set<Listener>>()

  constructor(ctx: Context) {
    super(ctx, SessionListChangesService.provide)
    ctx.effect(
      () => () => {
        for (const listener of [...this.watching.values()].flatMap(held => [...held]))
          listener.closed()
        this.watching.clear()
      },
      'session-list-changes',
    )
  }

  readonly subscribe = (tenant: string, listener: Listener): (() => void) => {
    const held = this.watching.get(tenant) ?? new Set()
    this.watching.set(tenant, held.add(listener))
    return () => {
      held.delete(listener)
      if (held.size === 0 && this.watching.get(tenant) === held) this.watching.delete(tenant)
    }
  }

  readonly tell = (tenant: string): void => {
    for (const listener of this.watching.get(tenant) ?? []) listener.changed()
  }
}

export const sessionListChangesKey = SessionListChangesService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionListChanges: SessionListChangesService
  }
}
