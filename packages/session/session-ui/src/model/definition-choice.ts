import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { Cells, OfferedChoices, type ChoicesView, type Listing } from './offered-choices.ts'
import { notSent } from './session-driver.ts'

/** One Agent definition a new session may be of; the summary is what a person reads about it. One the
 * tenant holds and cannot use says why, and is not to be picked. */
export type DefinitionChoice = Readonly<{ name: string; summary: string; unusable?: string }>
export type DefinitionChoiceListing = Listing<DefinitionChoice>

export interface DefinitionChoiceSource {
  list(tenant: string): Promise<DefinitionChoiceListing>
  changed?(listener: () => void): () => void
}

/** The definition last picked for new sessions, kept per tenant; the empty text picks the deployment's own. */
export type DefinitionPicks = Readonly<{
  read(tenant: string): string | null
  write(tenant: string, name: string): void
}>

type Client = Pick<ClientOf<SessionProtocol>, 'read-session-defaults'>

/** The definitions on offer for a new session, per tenant, and the one a creation that names none takes. */
export class DefinitionChoiceStore {
  private readonly offered = new OfferedChoices<DefinitionChoice>()
  private readonly usual = new Cells<string | null>(null)
  private readonly client: Client
  readonly picks: DefinitionPicks | null

  constructor(client: Client, picks: DefinitionPicks | null = null) {
    this.client = client
    this.picks = picks
  }

  choices(tenant: string): ChoicesView<DefinitionChoice> {
    return this.offered.choices(tenant)
  }

  subscribeChoices(tenant: string, listener: () => void): () => void {
    return this.offered.subscribe(tenant, listener)
  }

  usualOf(tenant: string): string | null {
    return this.usual.read(tenant)
  }

  subscribeUsual(tenant: string, listener: () => void): () => void {
    return this.usual.subscribe(tenant, listener)
  }

  loadChoices(tenant: string): Promise<void> {
    return this.offered.load(tenant)
  }

  // Each reading of the list asks the server again which one is the usual; the list does not wait for it.
  attach(source: DefinitionChoiceSource): () => void {
    const changed = source.changed?.bind(source)
    return this.offered.attach({
      list: tenant => {
        void this.readUsual(tenant)
        return source.list(tenant)
      },
      ...(changed === undefined ? {} : { changed }),
    })
  }

  private async readUsual(tenant: string): Promise<void> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return
    const answer = await notSent(() => this.client['read-session-defaults']({ tenant: owner }))
    if (answer.outcome === 'succeeded') this.usual.show(tenant, answer.body.definition)
  }
}
