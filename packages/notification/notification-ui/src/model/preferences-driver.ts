import type { NotificationProtocol } from '@omne-harness/notification-protocol'
import { TIERED_STRATEGY_KIND } from '@omne-harness/notification-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { treeOf } from './json-tree.ts'
import {
  INITIAL,
  step,
  type Effect,
  type Event,
  type Pane,
  type State,
  type Write,
  type Written,
} from './preferences-machine.ts'

export type PreferencesDriverDeps = Readonly<{
  client: ClientOf<NotificationProtocol>
  tenant: TenantId
}>

const RECIPIENT = { kind: 'person' } as const

/** A call that threw, or an operation the server's revision does not have, never reached the server. */
function notSent<T>(call: () => Promise<T>): Promise<T | { readonly outcome: 'unavailable' }> {
  return Promise.resolve()
    .then(call)
    .catch(() => ({ outcome: 'unavailable' as const }))
}

/** Runs the machine of the subscriptions, the strategy and the destinations of one tenant. */
export class PreferencesDriver {
  #state: State = INITIAL
  readonly #listeners = new Set<() => void>()
  readonly #client: ClientOf<NotificationProtocol>
  readonly #tenant: TenantId
  #disposed = false

  constructor(deps: PreferencesDriverDeps) {
    this.#client = deps.client
    this.#tenant = deps.tenant
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  getState = (): State => this.#state

  open(): void {
    this.dispatch({ kind: 'open' })
  }

  close(): void {
    this.dispatch({ kind: 'close' })
  }

  retry(pane: Pane): void {
    this.dispatch({ kind: 'retry', pane })
  }

  /** Looks at one entrusted agent, by the reference of its session; the agent looked at before is let go. */
  pickAgent(ref: string): void {
    this.dispatch({ kind: 'pick-agent', ref })
  }

  retryAgent(): void {
    this.dispatch({ kind: 'retry-agent' })
  }

  write(write: Write): void {
    this.dispatch({ kind: 'write', write })
  }

  dispose(): void {
    this.#disposed = true
  }

  dispatch(event: Event): void {
    if (this.#disposed) return
    const next = step(this.#state, event)
    const changed = next.state !== this.#state
    this.#state = next.state
    for (const effect of next.effects) this.#run(effect)
    if (changed) for (const listener of this.#listeners) listener()
  }

  #run(effect: Effect): void {
    if (effect.kind === 'read') this.#read(effect.pane, effect.token)
    else if (effect.kind === 'read-agent') {
      const target = {
        tenant: this.#tenant,
        recipient: { kind: 'agent', ref: effect.ref },
      } as const
      void notSent(() => this.#client['read-strategy'](target)).then(answer =>
        this.dispatch({ kind: 'agent-read', token: effect.token, answer }),
      )
    } else
      void this.#send(effect.write).then(answer =>
        this.dispatch({ kind: 'written', landing: effect.landing, ...answer } as Written),
      )
  }

  #read(pane: Pane, token: number): void {
    const client = this.#client
    const tenant = { tenant: this.#tenant }
    const target = { ...tenant, recipient: RECIPIENT }
    if (pane === 'strategy') {
      void notSent(() => client['read-strategy'](target)).then(answer =>
        this.dispatch({ kind: 'strategy-read', token, answer }),
      )
      return
    }
    if (pane === 'subscriptions') {
      const ofTenant = client['list-tenant-subscriptions']
      void Promise.all([
        notSent(() => client['list-sources'](tenant)),
        notSent(() => client['list-subscriptions'](target)),
        ofTenant === undefined ? null : notSent(() => ofTenant(tenant)),
      ]).then(([sources, subscriptions, tenantRead]) =>
        this.dispatch({
          kind: 'subscriptions-read',
          token,
          sources,
          subscriptions,
          tenant: tenantRead,
        }),
      )
      return
    }
    void Promise.all([
      notSent(() => client['list-destinations'](target)),
      notSent(() => client['list-channels'](tenant)),
    ]).then(([destinations, channels]) =>
      this.dispatch({ kind: 'destinations-read', token, destinations, channels }),
    )
  }

  async #send(write: Write): Promise<Pick<Written, 'write' | 'answer'>> {
    const client = this.#client
    const target = { tenant: this.#tenant, recipient: RECIPIENT }
    switch (write.kind) {
      case 'subscription': {
        const { kind: _, ...change } = write
        const body = { ...target, ...change, term: { kind: 'standing' } } as const
        return { write: write.kind, answer: await notSent(() => client['set-subscription'](body)) }
      }
      case 'unsubscribe': {
        const { kind: _, ...key } = write
        const body = { ...target, ...key }
        return {
          write: write.kind,
          answer: await notSent(() => client['remove-subscription'](body)),
        }
      }
      case 'strategy': {
        const chosen =
          write.params === null
            ? null
            : { kind: TIERED_STRATEGY_KIND, params: treeOf(write.params) }
        const answer = await notSent(() => client['set-strategy']({ ...target, chosen }))
        return { write: write.kind, answer }
      }
      case 'focus':
        return {
          write: write.kind,
          answer: await notSent(() => client['set-focus']({ ...target, on: write.on })),
        }
      case 'add-destination': {
        const { kind: _, ...fields } = write
        const answer = await notSent(() => client['add-destination']({ ...target, ...fields }))
        return { write: write.kind, answer }
      }
      case 'change-destination': {
        const { kind: _, ...fields } = write
        const answer = await notSent(() => client['change-destination']({ ...target, ...fields }))
        return { write: write.kind, answer }
      }
      case 'remove-destination': {
        const answer = await notSent(() =>
          client['remove-destination']({ ...target, id: write.id }),
        )
        return { write: write.kind, answer }
      }
      case 'ceiling': {
        const body = {
          tenant: this.#tenant,
          recipient: { kind: 'agent', ref: write.agent },
          ceiling: write.ceiling,
        } as const
        return { write: write.kind, answer: await notSent(() => client['set-wake-ceiling'](body)) }
      }
    }
  }
}
