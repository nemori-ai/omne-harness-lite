/** How many idle seats that keep coming back may still be taken before their least stay: a round of the slots at most, there at the start, and a round comes back in each least stay. */
export class Credit {
  private readonly minStayMs: number
  private readonly most: () => number
  private spent = 0
  private at = 0

  constructor(minStayMs: number, most: () => number) {
    this.minStayMs = minStayMs
    this.most = most
  }

  spend(now: number): true | number {
    const each = this.minStayMs / this.most()
    this.spent = Math.max(0, this.spent - (now - this.at) / each)
    this.at = now
    const over = this.spent + 1 - this.most()
    if (over > 0) return now + over * each
    this.spent += 1
    return true
  }
}
