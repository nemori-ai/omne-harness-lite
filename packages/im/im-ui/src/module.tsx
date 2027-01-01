import { imProtocol } from '@omne-harness/im-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import {
  needPoint,
  needProtocol,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import type { Bindings } from './model/bindings.ts'
import type { Permissions, Workspaces } from './model/lent.ts'
import { ImDriver, type ImClient } from './model/im-driver.ts'
import { IM_MESSAGE_KIND } from './model/message-detail.ts'
import { imParts } from './parts.ts'
import { ImPage } from './view/im-page.tsx'
import { MessageDetail } from './view/message-detail.tsx'

export const IM_PAGE_ID = 'im'
const IM_PAGE_ORDER = 17

type Target = Readonly<{ page: string; subject?: string }>
/** Where the assembly puts what is filled in elsewhere: this module knows no other module. */
export type ImUiOptions = Readonly<{
  account?: (name: string) => Target
  conversation?: (session: string) => Target
  /** Where the detail of a release card is drawn, by its kind. */
  releaseDetail?: RenderPointSink<string>
  /** Where the accounts the person bound are read, asked a code for, and taken off. */
  bindings?: ServiceKey<Bindings>
  /** Where the workspaces the person can work in are listed, to pick the one colleagues may be answered from. */
  workspaces?: ServiceKey<Workspaces>
  /** Where the permissions of the tools are read and set: answering by itself is one of them. */
  permissions?: ServiceKey<Permissions>
}>

export const imTarget = (exchange: string): Target =>
  exchange === '' ? { page: IM_PAGE_ID } : { page: IM_PAGE_ID, subject: exchange }

/** The IM page, placed whether or not `im/v1` is served: while it is not, it says that nothing can be read. */
export function createImUiModule({
  account,
  conversation,
  releaseDetail,
  bindings,
  workspaces,
  permissions,
}: ImUiOptions = {}): ReturnType<typeof defineUiModule> {
  return defineUiModule({
    name: 'im-ui',
    needs: {
      im: needProtocol<ImClient>(imProtocol),
      bindings: needPoint(bindings, { optional: true }),
      workspaces: needPoint(workspaces, { optional: true }),
      permissions: needPoint(permissions, { optional: true }),
    },
    apply(shell, { im: client, bindings: own, workspaces: places, permissions: allowed }) {
      for (const part of imParts) part.declare(shell)
      releaseDetail?.put(shell, IM_MESSAGE_KIND, ({ subject }) => <MessageDetail value={subject} />)
      let held: Readonly<{ scope: string; driver: ImDriver }> | null = null
      const driverOf = (scope: string): ImDriver | undefined => {
        if (held?.scope === scope) return held.driver
        const tenant = readTenantText(scope)
        if (tenant === undefined) return undefined
        held = { scope, driver: new ImDriver({ client, tenant }) }
        return held.driver
      }
      const goes = (to: ((name: string) => Target) | undefined) =>
        to === undefined
          ? undefined
          : (name: string) => {
              const { page, subject } = to(name)
              shell.navigate(page, subject)
            }
      shell.contribute('pages', {
        id: IM_PAGE_ID,
        title: 'IM',
        order: IM_PAGE_ORDER,
        icon: 'contact',
        render({ scope, subject }) {
          const driver = scope === undefined ? undefined : driverOf(scope)
          return driver === undefined || scope === undefined ? null : (
            <ImPage
              key={scope}
              driver={driver}
              exchange={subject}
              onFill={goes(account)}
              onOpenSession={goes(conversation)}
              bindings={own}
              lent={{ tenant: scope, workspaces: places, permissions: allowed }}
            />
          )
        },
      })
    },
  })
}
