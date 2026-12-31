import {
  humanInterventionProtocol,
  type HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  needPoint,
  needProtocol,
  serviceKey,
  type ChoiceItem,
  type ChoicePutter,
  type PointSink,
  type Reader,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule, type ShellService } from '@omne-harness/shell-contract/cordis'
import type { ReactNode } from 'react'
import { CardsHub } from './model/cards-hub.ts'
import { awaitingCount } from './model/cards-machine.ts'
import { placeWaitingsOf, type PlaceWaitings } from './model/place-waitings.ts'
import type { RunsEnded } from './model/runs-ended.ts'
import type { SessionTitles } from './model/session-titles.ts'
import { sessionsWaitingOf, type SessionsWaiting } from './model/sessions-waiting.ts'
import { DecisionsPage } from './view/decisions-page.tsx'
import { PlaceCards } from './view/place-cards.tsx'
import { PendingBadge } from './view/pending-badge.tsx'
import { DetailHost, declareReleaseDetail } from './view/release-detail.tsx'
import { SessionCards } from './view/session-cards.tsx'
import { humanInterventionParts } from './parts.ts'

export const PAGE_ID = 'decisions'
export const PAGE_ORDER = 10
const IN_SESSION_ID = 'decisions-in-session'
const IN_PLACES_ID = 'decisions'
/** Whose inbox it is, as the point of the notification page keys it. */
const OF_PERSON = 'person'

export const sessionsWaitingKey = serviceKey<SessionsWaiting>('human-intervention.sessions-waiting')

/** What waits on the person in one session, for a page beside it: the same cards, answered where they stand. */
export type SessionAsks = Readonly<{ draw: (tenant: string, session: string) => ReactNode }>
export const sessionAsksKey = serviceKey<SessionAsks>('human-intervention.session-asks')

/** Where a page that has one block for each place takes what waits in them, and how one place of it is drawn. */
export type PlaceItemsSink = Readonly<{
  put: (
    shell: ChoicePutter,
    key: string,
    item: ChoiceItem<Readonly<{ place: string | null }>, PlaceWaitings>,
  ) => () => unknown
}>

export type HumanInterventionUiOptions = Readonly<{
  sessionDock?: PointSink<{ readonly session: string }>
  sessionTitles?: ServiceKey<SessionTitles>
  runsEnded?: ServiceKey<RunsEnded>
  placeItems?: PlaceItemsSink
  /** The page a session is shown on, for the way there from its block. */
  conversation?: (session: string) => Readonly<{ page: string; subject?: string }>
}>

type UiModule = ReturnType<typeof defineUiModule>

function contribute(
  shell: ShellService,
  hub: CardsHub,
  options: HumanInterventionUiOptions,
  titles: Reader<SessionTitles>,
  ended: Reader<RunsEnded>,
): void {
  const { conversation } = options
  const openPlace =
    conversation &&
    ((session: string) => {
      const target = conversation(session)
      shell.navigate(target.page, target.subject)
    })
  shell.contribute('pages', {
    id: PAGE_ID,
    title: '待你决定',
    order: PAGE_ORDER,
    icon: 'awaiting',
    badge: ({ scope }) => (scope === undefined ? null : <PendingBadge hub={hub} tenant={scope} />),
    render: ({ scope }) =>
      scope === undefined ? null : (
        <DetailHost.Provider value={shell}>
          <DecisionsPage hub={hub} tenant={scope} titles={titles} openPlace={openPlace} />
        </DetailHost.Provider>
      ),
  })
  shell.contribute('actions', {
    id: 'human-intervention.waiting',
    title: '去「待你决定」',
    group: '页面',
    kind: 'ui',
    order: 1,
    keys: [{ chord: 'Mod+Shift+A', layer: 'global' }],
    available: () => true,
    run: () => shell.navigate(PAGE_ID),
  })
  options.sessionDock?.contribute(shell, {
    id: IN_SESSION_ID,
    order: 0,
    render: ({ scope, subject }) =>
      scope === undefined ? null : (
        <DetailHost.Provider value={shell}>
          <SessionCards hub={hub} tenant={scope} session={subject.session} ended={ended} />
        </DetailHost.Provider>
      ),
  })
  options.placeItems?.put(shell, OF_PERSON, {
    id: IN_PLACES_ID,
    title: '等你决定',
    ...placeWaitingsOf(hub),
    render: ({ scope, subject }) =>
      scope === undefined ? null : (
        <DetailHost.Provider value={shell}>
          <PlaceCards hub={hub} tenant={scope} place={subject.place} />
        </DetailHost.Provider>
      ),
  })
}

/** Reports the awaiting-answer count of the shell's tenant to the figure; it follows the tenant, not a view. */
function reportAwaiting(shell: ShellService, hub: CardsHub): () => void {
  let held: (() => void) | null = null
  let followed: string | undefined | null = null
  const follow = (scope: string | undefined): void => {
    if (scope === followed) return
    followed = scope
    held?.()
    held = null
    const tenant = scope === undefined ? undefined : readTenantText(scope)
    if (tenant === undefined) {
      shell.figure({ doing: 'idle', waiting: 0 })
      return
    }
    const driver = hub.driver(tenant)
    const report = (): void =>
      shell.figure({
        doing: 'idle',
        waiting: awaitingCount(driver.getState()),
        waitingPage: PAGE_ID,
      })
    const stop = driver.subscribe(report)
    const release = driver.retain()
    report()
    held = () => {
      stop()
      release()
    }
  }
  const unsubscribe = shell.scope.subscribe(follow)
  follow(shell.scope.get())
  return () => {
    unsubscribe()
    held?.()
  }
}

export function createHumanInterventionUiModule(
  options: HumanInterventionUiOptions = {},
): UiModule {
  return defineUiModule({
    name: 'human-intervention-ui',
    needs: {
      humanIntervention:
        needProtocol<ClientOf<HumanInterventionProtocol>>(humanInterventionProtocol),
      sessionTitles: needPoint(options.sessionTitles, { optional: true }),
      runsEnded: needPoint(options.runsEnded, { optional: true }),
    },
    apply(shell, { humanIntervention: client, sessionTitles, runsEnded }, provide) {
      for (const part of humanInterventionParts) part.declare(shell)
      const hub = new CardsHub({ client })
      provide(sessionsWaitingKey, sessionsWaitingOf(hub))
      provide(sessionAsksKey, {
        draw: (tenant, session) => (
          <DetailHost.Provider value={shell}>
            <PlaceCards hub={hub} tenant={tenant} place={session} />
          </DetailHost.Provider>
        ),
      })
      const stopFigure = reportAwaiting(shell, hub)
      declareReleaseDetail(shell)
      contribute(shell, hub, options, sessionTitles, runsEnded)
      return () => {
        stopFigure()
        hub.dispose()
      }
    },
  })
}
