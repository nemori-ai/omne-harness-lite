import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeWhole } from '@omne-harness/assembly-cordis'
import type { PortFetch } from '@electron-webhost/port-fetch'
import type { PageNotice } from '../shared/page-version.ts'
import type { Logger } from './log.ts'
import type { CookieJar } from './cookie-jar.ts'
import { pageFeed, type PageFeed } from './page-feed.ts'
import {
  UPDATE_START,
  stepUpdate,
  type Offered,
  type Update,
  type UpdateEffect,
  type UpdateEvent,
  type UpdateState,
} from './page-update-machine.ts'
import type { Mount } from './page-trial.ts'
import { PAGE_VERSIONS_DIR, type PageVersions } from './page-versions.ts'

/** What outlives a start of the app: where the update stands, and the local name each downloaded version was installed under. */
export type KeptUpdate = Readonly<{
  state: UpdateState
  installed: Readonly<Record<string, string>>
  /** Digests of versions left for good, after a fall in their trial or the person's way back: not taken again. */
  dropped?: readonly string[]
}>

export type UpdateStore = Readonly<{
  read(): KeptUpdate | undefined
  write(kept: KeptUpdate): void
}>

export type OffersContext = Readonly<{
  feed: PageFeed
  store: UpdateStore
  versions: Pick<PageVersions, 'install' | 'rootOf'>
  incoming(digest: string): string
  servingDigest(): string
  candidate(root: string): Promise<Mount>
  /** A switch or a trial is under way: what the server lists waits. */
  busy(): boolean
  switchTo(version: string): Promise<void>
  note(notice: PageNotice): void
  ask(offered: Offered): void
  withdraw(offered: Offered): void
  log: Logger
}>

export type PageOffers = Readonly<{
  offer(): Promise<void>
  answer(
    event: Readonly<{ kind: 'now' | 'later'; offered: Offered }> | Readonly<{ kind: 'idle' }>,
  ): void
  resume(): void
  waiting(): boolean
  drop(version: string): void
}>

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The versions the server supplies, through T5: downloaded, checked, installed and started out of sight before anyone is asked. Refusals hold for this run of the app. */
export function pageOffers(ctx: OffersContext): PageOffers {
  const kept = ctx.store.read()
  let installed = kept?.installed ?? {}
  let dropped = kept?.dropped ?? []
  let update: Update = { state: kept?.state ?? UPDATE_START.state, refused: [...dropped] }
  const keep = () => ctx.store.write({ state: update.state, installed, dropped })
  const downloads = new Map<string, AbortController>()

  function apply(event: UpdateEvent): void {
    const step = stepUpdate(update, event)
    update = step.update
    keep()
    for (const effect of step.effects)
      void run(effect).catch(err =>
        ctx.log.error({ err, effect: effect.kind }, 'page version: an update step failed'),
      )
  }

  async function download(offered: Offered): Promise<void> {
    const controller = new AbortController()
    downloads.set(offered.digest, controller)
    const into = ctx.incoming(offered.digest)
    try {
      await rm(into, { recursive: true, force: true })
      await ctx.feed.download(offered, into, controller.signal)
      const done = await ctx.versions.install(into, offered.version)
      if (done.kind === 'refused') return apply({ kind: 'failed', offered, reason: done.reason })
      installed = { ...installed, [offered.digest]: done.version }
      ctx.log.info({ offered, version: done.version }, 'page version: downloaded and installed')
      apply({ kind: 'downloaded', offered })
    } catch (err) {
      if (!controller.signal.aborted) apply({ kind: 'failed', offered, reason: messageOf(err) })
    } finally {
      downloads.delete(offered.digest)
      await rm(into, { recursive: true, force: true })
    }
  }

  async function tryOut(offered: Offered): Promise<void> {
    const version = installed[offered.digest]
    if (version === undefined) return apply({ kind: 'not-ready', offered, reason: 'not-installed' })
    const mount = await ctx.candidate(ctx.versions.rootOf(version))
    apply(
      mount === 'mounted'
        ? { kind: 'ready', offered }
        : { kind: 'not-ready', offered, reason: mount },
    )
  }

  async function run(effect: UpdateEffect): Promise<void> {
    switch (effect.kind) {
      case 'download':
        return download(effect.offered)
      case 'discard':
        return void downloads.get(effect.offered.digest)?.abort()
      case 'try':
        return tryOut(effect.offered)
      case 'stop-trying':
        // A try out of sight cannot be stopped halfway; what it answers is about a version no longer in hand.
        return
      case 'ask':
        return ctx.ask(effect.offered)
      case 'withdraw':
        return ctx.withdraw(effect.offered)
      case 'switch': {
        const version = installed[effect.offered.digest]
        if (version === undefined)
          return ctx.log.warn({ effect }, 'page version: nothing installed to switch to')
        return ctx.switchTo(version)
      }
      case 'tell':
        return ctx.note(effect.notice)
    }
  }

  return {
    async offer() {
      if (ctx.busy()) return
      const versions = await ctx.feed.list()
      if (versions !== undefined) apply({ kind: 'listed', versions, serving: ctx.servingDigest() })
    },
    answer: apply,
    resume: () => apply({ kind: 'restarted' }),
    waiting: () => update.state.kind === 'asking' || update.state.kind === 'waiting',
    drop(version) {
      const digest = Object.entries(installed).find(([, name]) => name === version)?.[0]
      if (digest === undefined || dropped.includes(digest)) return
      dropped = [...dropped, digest]
      update = { ...update, refused: [...update.refused, digest] }
      keep()
    },
  }
}

const STATES = new Set(['unknown', 'downloading', 'trying', 'asking', 'waiting'])

function keptOf(value: unknown): KeptUpdate | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const { state, installed } = value as { state?: { kind?: unknown }; installed?: unknown }
  const known = typeof state?.kind === 'string' && STATES.has(state.kind)
  const names = installed !== null && typeof installed === 'object'
  const { dropped } = value as { dropped?: unknown }
  const listed = Array.isArray(dropped) && dropped.every(each => typeof each === 'string')
  return known && names && (dropped === undefined || listed) ? (value as KeptUpdate) : undefined
}

export function fileUpdateStore(
  path: string,
  write: (path: string, text: string) => void,
): UpdateStore {
  return {
    read() {
      try {
        return keptOf(JSON.parse(readFileSync(path, 'utf8')))
      } catch {
        return undefined
      }
    },
    write: kept => write(path, `${JSON.stringify(kept)}\n`),
  }
}

type ServerOffersInput = Readonly<{
  upstream: PortFetch
  cookies: Pick<CookieJar, 'cookieHeader'>
  userData: string
  servingRoot: () => string
  log: Logger
}>

/** The offers of the connected server as the app runs them: downloads under the user data directory, the update kept beside the versions. */
export function serverOffers(
  input: ServerOffersInput,
): Pick<OffersContext, 'feed' | 'store' | 'incoming' | 'servingDigest'> {
  const versions = join(input.userData, PAGE_VERSIONS_DIR)
  return {
    feed: pageFeed(input),
    store: fileUpdateStore(join(versions, 'update.json'), (path, text) => {
      mkdirSync(dirname(path), { recursive: true })
      writeWhole(path, text)
    }),
    incoming: digest => join(versions, 'incoming', digest),
    servingDigest() {
      try {
        return createHash('sha256')
          .update(readFileSync(join(input.servingRoot(), 'manifest.json')))
          .digest('hex')
      } catch {
        return ''
      }
    },
  }
}
