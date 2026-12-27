import type {
  AppRun,
  DesktopEyes,
  Look,
  Picture,
  PictureKept,
  Readiness,
  ShownWindow,
  Whereabouts,
} from '@omne-harness/computer'
import type { DesktopScreen, Permission } from '@omne-harness/computer-contract'
import { helperLive } from './live.ts'
import { HelperLate, HelperLost, type Heard, type Helper } from './helper.ts'

/** Starting an application was asked for and no answer came: whether it started is not known. */
export class StartUnknown extends Error {}

/** How long each question may take. An answer that comes later is no answer. */
export type HelperWaits = Readonly<{
  briefMs: number
  /** The first list of applications waits for the disk. */
  appsMs: number
  /** Over the helper's own limit for reading a window, and for an application that is slow to tell of itself. */
  lookMs: number
  guideMs: number
  startMs: number
}>
export const DEFAULT_HELPER_WAITS: HelperWaits = {
  briefMs: 10_000,
  appsMs: 30_000,
  lookMs: 20_000,
  guideMs: 150_000,
  startMs: 30_000,
}

/** The desktop of this machine as the helper tells it; its answers have the form of this port already. */
export function helperEyes(helper: Helper, waits: HelperWaits = DEFAULT_HELPER_WAITS): DesktopEyes {
  const ask = async <T>(what: string, input: object, waitMs: number) =>
    (await helper.ask(what, input, waitMs)).answer as T
  /** What is asked of one application waits for that application: an answer that is late says nothing of the helper. */
  const askApp = (what: string, input: object, waitMs: number): Promise<Heard> =>
    helper.ask(what, input, waitMs).catch((error: unknown) => {
      if (error instanceof HelperLate) return { answer: 'no-answer' }
      throw error
    })
  const start = async <T>(input: object, waitMs: number): Promise<T> => {
    try {
      return await ask<T>('start', { ...input, waitMs }, waitMs + waits.startMs)
    } catch (error) {
      if (error instanceof HelperLost) throw new StartUnknown(error.message)
      throw error
    }
  }
  return {
    live: helperLive(helper),
    async readiness() {
      try {
        return await ask<Readiness>('readiness', {}, waits.briefMs)
      } catch (error) {
        if (error instanceof HelperLost) return { kind: 'away', because: 'helper' }
        throw error
      }
    },
    guide: permissions => ask<readonly Permission[]>('guide', { permissions }, waits.guideMs),
    apps: () => ask<readonly AppRun[]>('apps', {}, waits.appsMs),
    windows: async run =>
      (await askApp('windows', { run }, waits.briefMs)).answer as Awaited<
        ReturnType<DesktopEyes['windows']>
      >,
    mayBeThere: (run, number) => ask<boolean>('there', { run, number }, waits.briefMs),
    whereabouts: () => ask<Whereabouts>('whereabouts', {}, waits.briefMs),
    async site(window) {
      const { answer } = await askApp('site', { window }, waits.lookMs)
      return answer === 'no-answer' ? null : (answer as string | null)
    },
    async look(window, under) {
      const { answer } = await askApp('look', { window, under }, waits.lookMs)
      const seen = answer as Look | Exclude<Look['kind'], 'seen'>
      return typeof seen === 'string' ? { kind: seen } : seen
    },
    async glance(window) {
      const { answer } = await askApp('glance', { window }, waits.lookMs)
      return Array.isArray(answer) ? (answer as number[]) : []
    },
    async picture(window, of, longSide) {
      const under = typeof of === 'string' ? of : null
      const part = typeof of === 'object' && of !== null && { part: of }
      const asked = { window, under, longSide, ...part }
      const { answer, bytes } = await askApp('picture', asked, waits.lookMs)
      if (bytes === undefined) return answer as PictureKept
      const { width, height, ...rest } = answer as Pick<Picture, 'part' | 'window'> &
        Readonly<{ width: number; height: number }>
      return { ...rest, image: { width, height, mediaType: 'image/png', bytes } }
    },
    screens: () => ask<readonly DesktopScreen[]>('screens', {}, waits.briefMs),
    shown: () => ask<readonly ShownWindow[]>('shown', {}, waits.appsMs),
    async frame(screen, part, windows) {
      const { answer, bytes } = await helper.ask('frame', { screen, part, windows }, waits.lookMs)
      if (bytes === undefined) return answer as 'gone'
      const { width, height } = answer as Readonly<{ width: number; height: number }>
      return { width, height, png: bytes }
    },
    start: (app, batch, waitMs) => start({ app, batch }, waitMs),
    stage: async (run, asksForWindow) =>
      (await askApp('stage', { run, window: asksForWindow }, waits.briefMs)).answer as Awaited<
        ReturnType<DesktopEyes['stage']>
      >,
    file: path => ask('file', { path }, waits.briefMs),
    openFile: (app, { path, id }, batch, waitMs) =>
      start({ app, batch, file: { path, id } }, waitMs),
  }
}
