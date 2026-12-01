/** How a person knows a shipped calendar: its name and one line on what it follows. */
export type CalendarTitle = Readonly<{ title: string; description: string }>

export const shippedCalendarTitles: Readonly<Record<string, CalendarTitle>> = Object.freeze({
  'cn-legal-holidays': {
    title: '中国法定节假日',
    description: '按国务院公布的放假与调休安排，含补班日。',
  },
  'jp-legal-holidays': { title: '日本法定节假日', description: '按日本的国民祝日。' },
  'us-federal-holidays': { title: '美国联邦假日', description: '按美国联邦政府的公共假日。' },
})

/** The name of a shipped calendar; undefined for one this release does not ship. */
export function calendarTitleOf(calendarId: string): string | undefined {
  return Object.hasOwn(shippedCalendarTitles, calendarId)
    ? shippedCalendarTitles[calendarId]?.title
    : undefined
}
