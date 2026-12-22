/** Which application, however it is called: its bundle and who signed it. Never shown; people see the name. */
export type AppKey = string

/** Which question the person is asked before it is used. */
export const APP_CLASSES = ['ordinary', 'sensitive', 'web'] as const
export type AppClass = (typeof APP_CLASSES)[number]

export type AppIdentity = Readonly<{ key: AppKey; name: string; class: AppClass }>

/** What the agent may ever do with it, whatever the person allowed. */
export type AppStanding = 'open' | 'look-only' | 'off-limits'

export type AppInfo = AppIdentity & Readonly<{ running: boolean; standing: AppStanding }>
