import { browserProtocol } from '@omne-harness/browser-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import {
  needPoint,
  needProtocol,
  type PointSink,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import type { Heard } from '@omne-harness/ui-kit'
import { Looks } from './model/looks.ts'
import { tabsHeard, type BrowserClient } from './model/client.ts'
import { browserParts } from './parts.ts'
import { BrowserPage } from './view/browser-page.tsx'
import { SessionBrowser } from './view/session-browser.tsx'
import { TabCard } from './view/tab-card.tsx'

export const BROWSER_TAB_KIND = 'browser-tab'
export const BROWSER_IN_SESSION = 'browser'
export const BROWSER_TAB_ORDER = 20
const BROWSER_PAGE = 'browser'
const BROWSER_PAGE_ORDER = 25

/** Opens a session with its side area at one tab of it. */
export type SideOpener = Readonly<{ open: (session: string, side: string) => void }>

export type BrowserUiOptions = Readonly<{
  /** Where a card draws the typed value of its detail, by its kind. */
  releaseDetail?: RenderPointSink<string>
  sessionSide?: PointSink<{ readonly session: string }>
  /** By which a card leads to its page beside the session; without it the card only names the page. */
  sideOpener?: ServiceKey<SideOpener>
}>

type UiModule = ReturnType<typeof defineUiModule>

function tabOf(subject: string): string | undefined {
  try {
    const tab = (JSON.parse(subject) as { tab?: unknown }).tab
    return typeof tab === 'string' && tab !== '' ? tab : undefined
  } catch {
    return undefined
  }
}

/** The page a hand-off card is about, the live browser of a session beside it, and the page of what the browser keeps; where the first two go, the assembly says. */
export function createBrowserUiModule(options: BrowserUiOptions = {}): UiModule {
  return defineUiModule({
    name: 'browser-ui',
    needs: {
      browser: needProtocol<BrowserClient>(browserProtocol),
      side: needPoint(options.sideOpener, { optional: true }),
    },
    apply(shell, { browser: client, side }) {
      const looks = new Looks()
      for (const part of browserParts) part.declare(shell)
      const watches = new Map<string, Heard>()
      const reachOf = (scope: string | undefined) => {
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        if (scope === undefined || tenant === undefined) return undefined
        const watch = watches.get(scope) ?? tabsHeard(client, tenant)
        watches.set(scope, watch)
        return { client, tenant, watch }
      }
      options.releaseDetail?.put(shell, BROWSER_TAB_KIND, ({ scope, subject, generic }) => {
        const reach = reachOf(scope)
        const tab = tabOf(subject)
        return reach === undefined || tab === undefined ? (
          generic()
        ) : (
          <TabCard
            {...reach}
            tab={tab}
            onSee={({ session }) => {
              looks.pick(session, tab)
              side.get()?.open(session, BROWSER_IN_SESSION)
            }}
          />
        )
      })
      shell.contribute('pages', {
        id: BROWSER_PAGE,
        title: '浏览器',
        order: BROWSER_PAGE_ORDER,
        icon: 'reading',
        group: 'utility',
        render: ({ scope }) => {
          const reach = reachOf(scope)
          return reach === undefined ? null : <BrowserPage {...reach} />
        },
      })
      options.sessionSide?.contribute(shell, {
        id: BROWSER_IN_SESSION,
        order: BROWSER_TAB_ORDER,
        label: '浏览器',
        fills: true,
        render: ({ scope, subject }) => {
          const reach = reachOf(scope)
          return reach === undefined ? null : (
            <SessionBrowser {...reach} session={subject.session} looks={looks} />
          )
        },
      })
      return () => watches.clear()
    },
  })
}
