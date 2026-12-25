/** Finding a directory of this machine, which is where the server runs too. */
export const PLACE_IPC = { pickDirectory: 'omne:place:pick-directory' } as const

/** Given to the preload script when the server runs on this machine; without it the page has no `place`. */
export const SERVER_HERE = '--omne-server-here'

/** Where something is on this machine, and nothing of what is in it. */
export interface PlaceBridge {
  /** Lets the person choose a directory; null when they chose none. */
  pickDirectory(this: void): Promise<string | null>
  /** The path of a file the person just dropped on the page; null when it is none of this machine. */
  pathOf(this: void, file: File): string | null
}

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/u

export function runsHere(server: string): boolean {
  return URL.canParse(server) && LOOPBACK.test(new URL(server).hostname)
}
