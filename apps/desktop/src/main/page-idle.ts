export type IdleWatch = Readonly<{
  thresholdMs: number
  /** How long the system has had no input, in seconds. */
  idleSeconds(): number
  /** The page has a turn running or words not sent; a page that cannot say counts as busy. */
  pageBusy(): Promise<boolean>
  waiting(): boolean
  idle(): void
}>

/** One look for idle: a version waits, the system has been idle long enough, and the page is not busy. */
export async function lookForIdle(watch: IdleWatch): Promise<boolean> {
  if (!watch.waiting() || watch.idleSeconds() * 1000 < watch.thresholdMs) return false
  if (await watch.pageBusy().catch(() => true)) return false
  watch.idle()
  return true
}
