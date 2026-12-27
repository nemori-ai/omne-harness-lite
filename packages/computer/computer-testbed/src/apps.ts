import { join } from 'node:path'

export type App = Readonly<{ name: string; bundle: string; source: string; hidden: boolean }>

/** Under this bundle and its certificate the owner of this machine allowed it: change either and it must be asked again. */
export const HAND: App = {
  name: 'OMNE Trial Helper',
  bundle: 'ai.nemori.trial.helper',
  source: 'hand',
  hidden: true,
}
const windowed = (name: string): App => ({
  name: `Testbed ${name}`,
  // Not one of this product's own programs to the helper: those are never looked at.
  bundle: `test.computer-testbed.${name.toLowerCase()}`,
  source: 'window',
  hidden: false,
})
export const PERSON = windowed('Person')
export const SUBJECT = windowed('Subject')
/** The window of the trials made with SwiftUI alone. */
export const MODERN: App = { ...windowed('Modern'), source: 'modern' }
/** Comes to the front by itself when it starts, as many applications do. */
export const FORWARD = windowed('Forward')
export const BOXES: App = {
  name: 'Trial Boxes',
  bundle: 'test.computer-testbed.boxes',
  source: 'boxes',
  hidden: false,
}
/** Only draws, and tells of nothing that is in its window. */
export const CANVAS: App = {
  name: 'Trial Canvas',
  bundle: 'test.computer-testbed.canvas',
  source: 'canvas',
  hidden: false,
}
export const ENGINE: App = {
  name: 'Trial Shell',
  bundle: 'test.computer-testbed.engine',
  source: 'engine',
  hidden: false,
}

/** One program under as many names and identities as there may be agents, each of them at one of its own. */
export const DESKS: readonly App[] = Array.from({ length: 8 }, (_, at) => ({
  name: `Trial Desk ${String(at + 1)}`,
  bundle: `test.computer-testbed.desk${String(at + 1)}`,
  source: 'desk',
  hidden: false,
}))

/** The same once more, that asks for the front as soon as it is shown, as those do that asked for it while they were hidden. */
export const EAGER: App = {
  name: 'Trial Eager',
  bundle: 'test.computer-testbed.eager',
  source: 'desk',
  hidden: false,
}

/** Where `scripts/build.ts` puts it. */
export const appPath = (app: App): string =>
  join(import.meta.dirname, '..', 'out', `${app.name}.app`)
