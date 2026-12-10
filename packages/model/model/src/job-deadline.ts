/** Whether the clock has passed the deadline; a moment either side cannot be read decides nothing. */
export function deadlinePassed(now: string, deadline: string): boolean {
  const at = Date.parse(now)
  const due = Date.parse(deadline)
  return !Number.isNaN(at) && !Number.isNaN(due) && at > due
}
