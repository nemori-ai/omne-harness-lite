import { drbProtocol, type DrbProtocol } from '@omne-harness/drb-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  needPoint,
  needProtocol,
  PROTOCOLS_POINT,
  serviceKey,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import { createAttached, type DrbAttached } from './model/attached.ts'
import { createDrbChoices, type DrbChoices } from './model/choices.ts'
import type { DrbSessionPicker } from './model/sessions.ts'
import { drbParts } from './parts.ts'
import { DrbPage } from './view/drb-page.tsx'
import { DrbObjectPicker, type ObjectPickerSubject } from './view/object-picker.tsx'

export const DRB_PAGE_ID = 'drbs'
export const DRB_PAGE_ORDER = 16
/** The source DRB is to notification, as the server registers it on notification.sources. */
const DRB_SOURCE = 'drb.drbs'

export const drbTarget = (drb: string): Readonly<{ page: string; subject: string }> => ({
  page: DRB_PAGE_ID,
  subject: drb,
})

export const drbChoicesKey = serviceKey<DrbChoices>('drb.choices')
/** What is attached to a session, and each change of it, on the client tree while `drbs/v2` is mounted. */
export const drbAttachedKey = serviceKey<DrbAttached>('drb.attached')

/** What the assembly hands in: where a session is picked, as the session interface provides it, without which the page
 * hands to no session; the notification page's point of pickers, without which a DRB is only subscribed to as a whole; where a session opens, at a run when one is named, without which a handoff links to none; and the places a missing condition is met at. */
export type DrbPlace = (identity: string) => Readonly<{ page: string; subject?: string }>

export type DrbUiOptions = Readonly<{
  sessions?: ServiceKey<DrbSessionPicker>
  objectPickers?: RenderPointSink<ObjectPickerSubject>
  conversation?: (session: string, run?: string) => Readonly<{ page: string; subject: string }>
  places?: Readonly<Record<string, DrbPlace>>
}>

const DRB_PROTOCOL = `${drbProtocol.name}/v${String(drbProtocol.major)}`

/** The revision the server has of the protocol now, as the connection tells it; undefined when it said none. */
function servedRevision(shell: Pick<ShellService, 'registry'>): number | undefined {
  const served = shell
    .registry()
    .placed.find(({ point, key }) => point === PROTOCOLS_POINT && key === DRB_PROTOCOL)
  return (served?.item as Readonly<{ peerRevision?: number }> | undefined)?.peerRevision
}

/** The DRB page, placed whether or not `drbs/v2` is served. */
export function createDrbUiModule(options: DrbUiOptions = {}) {
  return defineUiModule({
    name: 'drb-ui',
    needs: {
      drb: needProtocol<ClientOf<DrbProtocol>>(drbProtocol),
      sessions: needPoint(options.sessions, { optional: true }),
    },
    apply(shell, { drb: client, sessions }, provide) {
      for (const part of drbParts) part.declare(shell)
      const choices = createDrbChoices(client)
      const { conversation } = options
      const opener =
        conversation === undefined
          ? {}
          : {
              onOpenSession: (session: string, run?: string) => {
                const target = conversation(session, run)
                shell.navigate(target.page, target.subject)
              },
            }
      const places = options.places ?? {}
      const placeOf = ({ kind, identity }: Readonly<{ kind: string; identity: string }>) => {
        if (!Object.hasOwn(places, kind)) return undefined
        const { page, subject } = places[kind]!(identity)
        return () => shell.navigate(page, subject)
      }
      provide(drbChoicesKey, choices)
      provide(
        drbAttachedKey,
        createAttached(client, () => servedRevision(shell)),
      )
      shell.contribute('pages', {
        id: DRB_PAGE_ID,
        title: 'DRB',
        order: DRB_PAGE_ORDER,
        icon: 'matter',
        render: ({ scope, subject }) =>
          scope === undefined ? null : (
            <DrbPage
              client={client}
              tenant={scope}
              {...(subject === undefined ? {} : { drb: subject })}
              sessions={sessions}
              onChange={choices.touch}
              placeOf={placeOf}
              {...opener}
            />
          ),
      })
      options.objectPickers?.put(shell, DRB_SOURCE, ({ subject }) => (
        <DrbObjectPicker choices={choices} subject={subject} />
      ))
    },
  })
}
