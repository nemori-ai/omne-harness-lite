/** The host of the points the widget host page carries; the main window never carries a point under it. */
export const DESK_HOST = 'desk'

/** Whether a point belongs to the widget host page rather than to the main window. */
export const isDeskPoint = (point: string): boolean => point.startsWith(`${DESK_HOST}.`)

/** The most characters the menu bar item shows of the sentence a plugin gives. */
export const MAX_TRAY_TITLE = 24
