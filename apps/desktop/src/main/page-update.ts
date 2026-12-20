import type { SuperviseConfig } from '@omne-harness/assembly'
import {
  DEVICE_PAGE_VERSION,
  DEVICE_PAGE_VERSION_CHOOSE,
  DEVICE_PAGE_VERSION_TOLD,
  type PageNotice,
  type PageVersionAnswer,
} from '../shared/page-version.ts'
import type { LocalRoute } from './app-protocol.ts'
import type { Logger } from './log.ts'
import { pageOffers, type OffersContext, type PageOffers } from './page-offers.ts'
import type { Offered } from './page-update-machine.ts'
import { runTrial, type Mount, type TrialDeps } from './page-trial.ts'
import type { PageVersions, Serving } from './page-versions.ts'

export const INSTALL_SWITCH = '--install-page-bundle='

/** The directory a command line asks to install as the next version of the page, when it asks. */
export function installRequest(argv: readonly string[]): string | undefined {
  const asked = argv.find(arg => arg.startsWith(INSTALL_SWITCH))?.slice(INSTALL_SWITCH.length)
  return asked === undefined || asked === '' ? undefined : asked
}

export type PageUpdateDeps = Readonly<{
  versions: PageVersions
  /** Serves this version from now on: the forwarding layer starts again on its files, the window loads again. */
  serve(serving: Serving): Promise<void>
  nudge(): void
  candidate(root: string): Promise<Mount>
  window: Pick<TrialDeps, 'watch' | 'stable' | 'reload' | 'after'>
  config: SuperviseConfig
  log: Logger
  /** Where versions the connected server supplies come from; absent: only the command line installs. */
  offers?: Pick<OffersContext, 'feed' | 'store' | 'incoming' | 'servingDigest'>
  askEveryMs?: number
  now?: () => number
  changed?: () => void
}>

export type PageUpdates = Readonly<{
  /** A trial is under way: it answers the failures of the main window, nobody else reloads or asks. */
  onTrial(): boolean
  install(directory: string): Promise<void>
  /** At the start of the app: goes on with the trial of a version that has not settled. */
  resume(): void
  offer(): Promise<void>
  answer: PageOffers['answer']
  waiting(): boolean
  back(): Promise<void>
  canGoBack(): boolean
  route: LocalRoute
}>

const json = (body: PageVersionAnswer): Response =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

const NO_CONTENT = (): Response => new Response(null, { status: 204 })

type RouteInput = Readonly<{
  answer: () => PageVersionAnswer
  looked(): void
  told(): void
  choose(version: string, choice: 'now' | 'later'): void
}>

/** What the main process answers the page itself: the version and what to tell, that it was told, and the person's choice. */
function versionRoute(input: RouteInput): LocalRoute {
  return request => {
    const { pathname } = new URL(request.url)
    if (request.method === 'GET' && pathname === DEVICE_PAGE_VERSION) {
      input.looked()
      return Promise.resolve(json(input.answer()))
    }
    if (request.method !== 'POST') return undefined
    if (pathname === DEVICE_PAGE_VERSION_TOLD) return Promise.resolve((input.told(), NO_CONTENT()))
    if (pathname !== DEVICE_PAGE_VERSION_CHOOSE) return undefined
    return request
      .json()
      .then((body: { version?: unknown; choice?: unknown }) => {
        const { version, choice } = body
        if (typeof version !== 'string' || (choice !== 'now' && choice !== 'later'))
          return new Response('bad choice', { status: 400 })
        input.choose(version, choice)
        return NO_CONTENT()
      })
      .catch(() => new Response('bad choice', { status: 400 }))
  }
}

const askOf = (offered: Offered): PageNotice => ({
  kind: 'ask',
  version: offered.version,
  note: offered.note,
  publisher: offered.publisher,
  time: offered.time,
  commit: offered.commit,
})

export function pageUpdates(deps: PageUpdateDeps, started: Serving): PageUpdates {
  const { versions, log } = deps
  let serving = started
  let trial = false
  let busy = false
  let asked: Offered | undefined
  let notice: PageNotice | null =
    started.unusable === undefined
      ? null
      : { kind: 'unusable', from: started.unusable.version, reason: started.unusable.reason }
  const note = (next: PageNotice): void => {
    notice = next
    log.info({ notice: next }, 'page version: something to tell the person')
    deps.nudge()
  }
  const serve = async (version: string): Promise<void> => {
    serving = { version, root: versions.rootOf(version), settled: false }
    await deps.serve(serving)
  }
  const failed = (err: unknown) => log.error({ err }, 'page version: the trial failed')

  async function onTrial(version: string): Promise<void> {
    trial = true
    try {
      const outcome = await runTrial({
        ...deps.window,
        tell: kind => versions.tell(version, kind),
        config: deps.config,
      })
      log.info({ version, outcome }, 'page version: the trial ended')
      if (outcome.kind !== 'went-back') return
      offers?.drop(version)
      await serve(outcome.to)
      note({ kind: 'fell', from: version, to: outcome.to, falls: outcome.falls })
    } finally {
      trial = false
      deps.changed?.()
    }
  }

  async function exclusively(work: () => Promise<void>): Promise<void> {
    if (busy || trial) return void log.warn({}, 'page version: an update is under way')
    busy = true
    try {
      await work()
    } finally {
      busy = false
      deps.changed?.()
    }
  }

  async function switchTo(version: string, told: PageNotice): Promise<void> {
    versions.switchTo(version)
    await serve(version)
    note(told)
    trial = true
    void onTrial(version).catch(failed)
  }

  async function install(directory: string): Promise<void> {
    const installed = await versions.install(directory)
    if (installed.kind === 'refused') return note({ kind: 'refused', reason: installed.reason })
    const { version } = installed
    if (version === serving.version) return
    const mount = await deps.candidate(versions.rootOf(version))
    if (mount !== 'mounted') return note({ kind: 'refused', reason: mount, version })
    log.info({ version }, 'page version: the candidate came up out of sight')
    await switchTo(version, { kind: 'switched', to: version })
  }

  const offers =
    deps.offers === undefined
      ? undefined
      : pageOffers({
          ...deps.offers,
          versions,
          candidate: deps.candidate,
          busy: () => busy || trial,
          switchTo: version =>
            exclusively(() => switchTo(version, { kind: 'switched', to: version })),
          note,
          ask(offered) {
            asked = offered
            note(askOf(offered))
          },
          withdraw(offered) {
            if (asked?.digest !== offered.digest) return
            asked = undefined
            if (notice?.kind === 'ask') notice = null
            deps.nudge()
          },
          log,
        })
  const now = deps.now ?? Date.now
  let askedAt = Number.NEGATIVE_INFINITY
  const offer = async (): Promise<void> => {
    askedAt = now()
    await offers?.offer().catch(err => log.error({ err }, 'page version: asking the server failed'))
  }

  return {
    onTrial: () => trial,
    async install(directory) {
      await exclusively(() =>
        install(directory).catch(err => {
          log.error({ err, directory }, 'page version: the install failed')
          note({ kind: 'refused', reason: err instanceof Error ? err.message : String(err) })
        }),
      )
    },
    resume() {
      if (!started.settled) void onTrial(started.version).catch(failed)
      offers?.resume()
    },
    offer,
    answer: event => offers?.answer(event),
    waiting: () => offers?.waiting() ?? false,
    back: () =>
      exclusively(async () => {
        const to = versions.previous()
        if (to === undefined) return
        const from = serving.version
        offers?.drop(from)
        await switchTo(to, { kind: 'back', from, to })
      }),
    canGoBack: () => !busy && !trial && versions.previous() !== undefined,
    route: versionRoute({
      answer: () => ({ version: serving.version, notice }),
      looked: () => void (now() - askedAt >= (deps.askEveryMs ?? 60_000) && offer()),
      told: () => void (notice = null),
      choose(version, choice) {
        if (asked?.version !== version) return
        const offered = asked
        asked = undefined
        if (notice?.kind === 'ask') notice = null
        offers?.answer({ kind: choice, offered })
      },
    }),
  }
}
