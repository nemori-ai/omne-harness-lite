type Waiting = Readonly<{ ask: () => Promise<void>; done: () => void }>

/** One ask is under way at a time. What comes meanwhile waits for it, and only the last of those is made. */
export class OneAtATime {
  private underWay = false
  private waiting: Waiting | null = null

  /** Settles when the ask was answered, or a later one took its place. */
  run(ask: () => Promise<void>): Promise<void> {
    if (!this.underWay) return this.start(ask)
    this.waiting?.done()
    return new Promise(done => {
      this.waiting = { ask, done }
    })
  }

  private async start(ask: () => Promise<void>): Promise<void> {
    this.underWay = true
    try {
      await ask()
    } finally {
      this.underWay = false
      const { waiting } = this
      this.waiting = null
      if (waiting !== null) void this.start(waiting.ask).finally(waiting.done)
    }
  }
}
