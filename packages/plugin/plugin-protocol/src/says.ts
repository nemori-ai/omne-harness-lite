/** What a place says when another plugin of the tenant puts the same key: the rival is named so a reader can lead to it. */
export const conflictSays = (rival: string): string => `with plugin ${rival}; neither is in effect`

const CONFLICT = /^with plugin (\S+); neither is in effect$/u

/** The plugin a place is in conflict with, from what the place says; undefined when it says something else. */
export const rivalIn = (says: string): string | undefined => CONFLICT.exec(says)?.[1]

/** What an impact line of another plugin says when this change ends their conflict: that one is in effect again. */
export const BACK_IN_EFFECT = 'conflict → in effect'
