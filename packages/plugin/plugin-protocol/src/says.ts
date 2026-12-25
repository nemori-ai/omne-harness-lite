/** What a place says when another plugin of the tenant puts the same key: the rival is named so a reader can lead to it. */
export const conflictSays = (rival: string): string => `with plugin ${rival}; neither is in effect`

const CONFLICT = /^with plugin (\S+); neither is in effect$/u

/** The plugin a place is in conflict with, from what the place says; undefined when it says something else. */
export const rivalIn = (says: string): string | undefined => CONFLICT.exec(says)?.[1]

/** What an impact line of another plugin says when this change ends their conflict: that one is in effect again. */
export const BACK_IN_EFFECT = 'conflict → in effect'

/** What an impact line of another plugin says when a required member of it loses its point with this change: all of that plugin waits. */
export const PLUGIN_WAITS =
  '→ waits: its point leaves with this plugin, so all of that plugin waits; it is all put again once the point is back'

/** What an impact line of another plugin says when an optional member of it loses its point with this change: only that member waits. */
export const ITEM_WAITS =
  '→ waits: its point leaves with this plugin; only this one waits, the rest of that plugin stays in effect, and this one is put again once the point is back'
