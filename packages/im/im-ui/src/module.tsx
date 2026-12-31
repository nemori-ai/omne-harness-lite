import { imProtocol } from '@omne-harness/im-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { needProtocol } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { ImDriver, type ImClient } from './model/im-driver.ts'
import { imParts } from './parts.ts'
import { ImPage } from './view/im-page.tsx'

export const IM_PAGE_ID = 'im'
const IM_PAGE_ORDER = 17

type Target = Readonly<{ page: string; subject?: string }>
/** Where the assembly puts what is filled in elsewhere: this module knows no other module. */
export type ImUiOptions = Readonly<{
  /** The page of the asset an account is, where its keys are filled in. */
  account?: (name: string) => Target
  conversation?: (session: string) => Target
}>

export const imTarget = (exchange: string): Target =>
  exchange === '' ? { page: IM_PAGE_ID } : { page: IM_PAGE_ID, subject: exchange }

/** The IM page, placed whether or not `im/v1` is served: while it is not, it says that nothing can be read. */
export function createImUiModule({ account, conversation }: ImUiOptions = {}): ReturnType<
  typeof defineUiModule
> {
  return defineUiModule({
    name: 'im-ui',
    needs: { im: needProtocol<ImClient>(imProtocol) },
    apply(shell, { im: client }) {
      for (const part of imParts) part.declare(shell)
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
          return driver === undefined ? null : (
            <ImPage
              key={scope}
              driver={driver}
              exchange={subject}
              onFill={goes(account)}
              onOpenSession={goes(conversation)}
            />
          )
        },
      })
    },
  })
}
