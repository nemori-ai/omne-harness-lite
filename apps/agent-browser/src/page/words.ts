// What the two scripts beside a page say to each other: they share its document and nothing else.

/** Whether the page is sealed is said by a name the host makes up for each tab, so a page can neither hear nor say it.
 * The engine runs the two scripts in either order: the one in the page's world asks once it listens. */
export const askedBy = (sealing: string): string => `${sealing}?`

export const HELD_EVENT = 'omne-held'
export const BUSY_EVENT = 'omne-busy'
export const COOKIE_EVENT = 'omne-cookie'
