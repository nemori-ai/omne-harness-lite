import { drbProtocol, type DrbProtocol } from '@omne-harness/drb-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  needPoint,
  needProtocol,
  serviceKey,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { createDrbChoices, type DrbChoices } from './model/choices.ts'
import type { DrbSessionPicker } from './model/sessions.ts'
import { drbParts } from './parts.ts'
import { DrbPage } from './view/drb-page.tsx'
import { DrbObjectPicker, type ObjectPickerSubject } from './view/object-picker.tsx'

export const DRB_PAGE_ID = 'drbs'
export const DRB_PAGE_ORDER = 16
/** The source DRB is to notification, as the server registers it on notification.sources. */
const DRB_SOURCE = 'drb.drbs'

/** The DRBs a tenant has in use, on the client tree while `drbs/v1` is mounted. */
export const drbChoicesKey = serviceKey<DrbChoices>('drb.choices')

/** What the assembly hands in: where a session is picked, as the session interface provides it, without which the page
 * hands to no session; and the notification page's point of pickers, without which a DRB is only subscribed to as a whole. */
export type DrbUiOptions = Readonly<{
  sessions?: ServiceKey<DrbSessionPicker>
  objectPickers?: RenderPointSink<ObjectPickerSubject>
}>

/** The DRB page, placed whether or not `drbs/v1` is served. */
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
      provide(drbChoicesKey, choices)
      shell.contribute('pages', {
        id: DRB_PAGE_ID,
        title: 'DRB',
        order: DRB_PAGE_ORDER,
        icon: 'matter',
        render: ({ scope }) =>
          scope === undefined ? null : (
            <DrbPage client={client} tenant={scope} sessions={sessions} onChange={choices.touch} />
          ),
      })
      options.objectPickers?.put(shell, DRB_SOURCE, ({ subject }) => (
        <DrbObjectPicker choices={choices} subject={subject} />
      ))
    },
  })
}
