/** What `supervise` tells `serve`, which it cannot tell by its standard input any more, when it is asked again. */
export const STOP_NOW_SIGNAL = 'SIGUSR2'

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
