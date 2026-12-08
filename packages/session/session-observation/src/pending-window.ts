import {
  INTERVAL_FLOOR,
  type ObservationDiagnostic,
  type ObservationRefreshPolicy,
} from './ports.ts'

/** The stretch after an anchor in which a stream may still come: the Model is asked at the short interval until it is spent. */
export class PendingWindow {
  readonly interval: number
  readonly #window: number
  #spent = 0
  #open = true

  constructor(
    policy: ObservationRefreshPolicy,
    diagnose: (diagnostic: ObservationDiagnostic) => void,
  ) {
    let interval = policy.pendingInterval
    if (!(interval >= INTERVAL_FLOOR)) {
      diagnose({
        code: 'observation.policy-clamped',
        detail: `pendingInterval ${String(interval)} ms is below the floor ${String(INTERVAL_FLOOR)} ms`,
      })
      interval = INTERVAL_FLOOR
    }
    this.interval = interval
    this.#window = policy.pendingWindow
  }

  get live(): boolean {
    return this.#open && this.#spent < this.#window
  }

  begin(): void {
    this.#spent = 0
    this.#open = true
  }

  end(): void {
    this.#open = false
  }

  spend(milliseconds: number): void {
    this.#spent += milliseconds
  }
}
