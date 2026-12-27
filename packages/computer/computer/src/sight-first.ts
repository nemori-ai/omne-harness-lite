/** What became of some steps in a window, as far as it matters to whoever asks for the person next: one way was refused, or
 * something was done by its place in a picture. */
export type Came = 'refused-one-way' | 'by-place' | 'neither'

/** Whether one way was refused there and none was tried by its place since. */
export const isBarredAfter = (wasBarred: boolean, came: Came): boolean =>
  came === 'neither' ? wasBarred : came === 'refused-one-way'

/** One who asks before that is told so, once: what only the person can do is never kept from them. */
export const asksPerson = (isBarred: boolean): Readonly<{ goes: boolean; isBarred: false }> => ({
  goes: !isBarred,
  isBarred: false,
})
