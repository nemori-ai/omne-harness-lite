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

/** What each shipped source is, said to a person by what it gives; the sources have no names of their own. */
export const shippedSourceTitles: Readonly<Record<string, string>> = Object.freeze({
  'gov-cn-annual-notice': '国务院的放假通知',
  'lanceliao-china-holiday-calender': '放假通知的一份转录',
  'cg-zhou-holiday-calendar': '用来核对的另一份转录',
  'cg-zhou-index-endyear': '下一年的安排公布了没有',
  'cao-syukujitsu-csv': '内阁府公布的祝日表',
  'vacanza-holidays-library': '用来核对的节假日库',
  'usc-6103-computed-rules': '按美国法典算出的联邦假日',
  'opm-federal-holidays-ics': '美国人事管理局公布的假日表',
  'federal-register-eo-feed': '总统令临时加的假日',
})

/** What a shipped source gives; undefined for one this release does not ship. */
export function sourceTitleOf(sourceId: string): string | undefined {
  return Object.hasOwn(shippedSourceTitles, sourceId) ? shippedSourceTitles[sourceId] : undefined
}

/** The name of a shipped calendar; undefined for one this release does not ship. */
export function calendarTitleOf(calendarId: string): string | undefined {
  return Object.hasOwn(shippedCalendarTitles, calendarId)
    ? shippedCalendarTitles[calendarId]?.title
    : undefined
}
