import { longRunProtocol } from '@omne-harness/long-run-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import {
  attachWhile,
  needPoint,
  needProtocol,
  serviceKey,
  type PointSink,
  type Reader,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { useSyncExternalStore, type ReactNode } from 'react'
import { LineDriver, type LongRunClient } from './model/line-driver.ts'
import { NextSession } from './model/next.ts'
import { afterOpening } from './model/words.ts'
import { longRunParts } from './parts.ts'
import { NextChoice } from './view/next-choice.tsx'
import { OpenItem } from './view/open-item.tsx'
import { LongRunPanel } from './view/panel.tsx'

export const LONG_RUN_TAB = 'long-run'
const TAB_ORDER = 5
/** How many conversations are kept in mind; one that is on show is never among those let go. */
const KEPT = 64

type Session = Readonly<{ session: string }>
/** Which conversations have this page: the others are not to show an empty tab. */
export type LongRunStanding = Readonly<{
  subscribe: (tenant: string, session: string, listener: () => void) => () => void
  isHidden: (tenant: string, session: string, tab: string) => boolean
}>
export const longRunStandingKey = serviceKey<LongRunStanding>('long-run.standing')

type SessionsCreated = Readonly<{
  subscribe: (listener: (tenant: string, session: string) => void) => () => void
}>
type SideOpener = Readonly<{ open: (session: string, side: string) => void }>
/** Draws the cards of a session that wait on the person: whoever owns the cards. */
type SessionAsks = Readonly<{ draw: (tenant: string, session: string) => ReactNode }>

/** Where the assembly puts each piece: this module knows no other module. */
export type LongRunUiOptions = Readonly<{
  sessionSide?: PointSink<Session>
  sessionVerbs?: PointSink<Session>
  newChoices?: PointSink<Readonly<Record<string, never>>>
  sessionsCreated?: ServiceKey<SessionsCreated>
  sideOpener?: ServiceKey<SideOpener>
  asks?: ServiceKey<SessionAsks>
}>

type UiModule = ReturnType<typeof defineUiModule>

function driversOf(client: LongRunClient) {
  const held = new Map<string, LineDriver>()
  return {
    clear: () => held.clear(),
    of(scope: string | undefined, session: string): LineDriver | undefined {
      const tenant = scope === undefined ? undefined : readTenantText(scope)
      if (tenant === undefined) return undefined
      const key = JSON.stringify([scope, session])
      const known = held.get(key)
      if (known !== undefined) return known
      if (held.size >= KEPT)
        for (const [other, driver] of held) if (!driver.isHeld()) held.delete(other)
      const made = new LineDriver({ client, tenant, session })
      held.set(key, made)
      return made
    },
  }
}

function Asks({
  reader,
  at,
}: Readonly<{ reader: Reader<SessionAsks>; at: readonly [string | undefined, string] }>) {
  const asks = useSyncExternalStore(reader.subscribe, reader.get)
  const [scope, session] = at
  return scope === undefined ? null : asks?.draw(scope, session)
}

/** Long runs for the person: chosen for a new session, opened from the menu of one, and a page beside those that have a book. */
export function createLongRunUiModule(options: LongRunUiOptions = {}): UiModule {
  return defineUiModule({
    name: 'long-run-ui',
    needs: {
      longRun: needProtocol<LongRunClient>(longRunProtocol),
      sessionsCreated: needPoint(options.sessionsCreated, { optional: true }),
      sideOpener: needPoint(options.sideOpener, { optional: true }),
      asks: needPoint(options.asks, { optional: true }),
    },
    apply(shell, { longRun: client, sessionsCreated, sideOpener, asks }, provide) {
      for (const part of longRunParts) part.declare(shell)
      const drivers = driversOf(client)
      const next = new NextSession()

      const open = async (scope: string, session: string, show: boolean): Promise<void> => {
        const opened = await drivers.of(scope, session)?.open()
        if (opened === undefined) return
        const said = afterOpening(opened)
        if (said !== null) shell.toast({ id: `long-run/${session}`, tone: 'attention', ...said })
        if (show && opened.kind === 'opened') sideOpener.get()?.open(session, LONG_RUN_TAB)
      }

      provide(longRunStandingKey, {
        subscribe: (scope, session, listener) =>
          drivers.of(scope, session)?.subscribe(listener) ?? (() => undefined),
        isHidden: (scope, session, tab) =>
          tab === LONG_RUN_TAB && (drivers.of(scope, session)?.getState().line ?? null) === null,
      })
      options.sessionSide?.contribute(shell, {
        id: LONG_RUN_TAB,
        order: TAB_ORDER,
        label: '长程',
        render: ({ scope, subject }) => {
          const driver = drivers.of(scope, subject.session)
          return driver === undefined ? null : (
            <LongRunPanel
              driver={driver}
              asks={<Asks reader={asks} at={[scope, subject.session]} />}
            />
          )
        },
      })
      options.sessionVerbs?.contribute(shell, {
        id: 'long-run.open',
        order: 0,
        render: ({ scope, subject: { session } }) => {
          const driver = drivers.of(scope, session)
          return driver === undefined || scope === undefined ? null : (
            <OpenItem driver={driver} onOpen={() => void open(scope, session, true)} />
          )
        },
      })
      options.newChoices?.contribute(shell, {
        id: 'long-run.next',
        order: 0,
        render: ({ scope }) =>
          scope === undefined ? null : <NextChoice next={next} tenant={scope} />,
      })
      const stop = attachWhile(sessionsCreated, source =>
        source.subscribe((scope, session) => {
          if (next.take(scope)) void open(scope, session, false)
        }),
      )
      return () => {
        stop()
        drivers.clear()
      }
    },
  })
}
