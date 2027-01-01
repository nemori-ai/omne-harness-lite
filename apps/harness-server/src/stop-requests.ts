/** What `supervise` tells `serve`, which it cannot tell by its standard input any more, when it is asked again. */
export const STOP_NOW_SIGNAL = 'SIGUSR2'

/** What the daemon says over the channel to a child. */
export const STOP_WORD = 'stop'
export const STOP_NOW_WORD = 'stop-now'

/** The first request stops and waits for what is in flight, the second does not wait, and more add nothing. One press in
 *  a terminal reaches `serve` as a signal and as its input closing, which only begins a stop: that is one request. */
export class StopRequests {
  readonly #stop = new AbortController()
  readonly #now = new AbortController()
  readonly #told: Readonly<{ stop?(from: string): void; stopNow?(): void }>
  #signals = 0

  constructor(told: Readonly<{ stop?(from: string): void; stopNow?(): void }> = {}) {
    this.#told = told
  }

  get stop(): AbortSignal {
    return this.#stop.signal
  }

  get stopNow(): AbortSignal {
    return this.#now.signal
  }

  begin(from: string): void {
    if (this.stop.aborted) return
    this.#stop.abort(from)
    this.#told.stop?.(from)
  }

  signalled(signal: 'SIGINT' | 'SIGTERM'): void {
    this.#signals += 1
    this.begin(signal)
    if (this.#signals > 1) this.now(signal)
  }

  now(from: string): void {
    this.begin(from)
    if (this.stopNow.aborted) return
    this.#now.abort(from)
    this.#told.stopNow?.()
  }
}

type Role = string | undefined
type Process = Pick<NodeJS.Process, 'on' | 'off' | 'connected' | 'platform'>

/** What a `serve` hears of a stop; gives the way to stop hearing. A child of the daemon (`role`, with a channel) keeps to
 *  the order of the daemon: a terminal and a service manager tell the whole group at once, and storage has to go last. */
export function hearStops(process: Process, requests: StopRequests, role: Role): () => void {
  const isLed = role !== undefined && process.connected
  const signals = {
    SIGINT: () => {
      if (!isLed) requests.signalled('SIGINT')
    },
    SIGTERM: () => {
      if (!isLed) requests.signalled('SIGTERM')
      else if (role === 'worker') requests.begin('SIGTERM')
    },
    ...(process.platform === 'win32'
      ? {}
      : { [STOP_NOW_SIGNAL]: () => requests.now('asked again') }),
  }
  const told = (said: unknown) => {
    const control: unknown = Object(said).control
    if (control === STOP_WORD) requests.begin('the daemon')
    if (control === STOP_NOW_WORD) requests.now('the daemon')
  }
  const left = () => requests.now('parent gone')
  for (const [signal, heard] of Object.entries(signals)) process.on(signal as NodeJS.Signals, heard)
  if (isLed) process.on('message', told).on('disconnect', left)
  return () => {
    for (const [signal, heard] of Object.entries(signals))
      process.off(signal as NodeJS.Signals, heard)
    process.off('message', told).off('disconnect', left)
  }
}
