import type { Notices, Owed } from '@omne-harness/im'
import {
  eventTypeNameSchema,
  sourceNameSchema,
  type NotificationSending,
  type SourceDeclaration,
} from '@omne-harness/notification-contract'
import type { ImHost } from './host.ts'

type Kind = Owed['kind']
type Words = Readonly<{
  label: string
  description: string
  title(owed: Owed): string
  body(owed: Owed): string
}>
const said = ({ who, text }: Owed): string => (who === '' ? text : `${who}：${text}`)

const WORDS: Readonly<Record<Kind, Words>> = {
  'somebody-looks-for-you': {
    label: '有同事找你',
    description: '有同事在 IM 里找助理或找你，助理没有替你答，内容写他说了什么。',
    title: ({ place, who }) =>
      place === who ? `${who} 在 IM 里找你` : `${who} 在「${place}」里找你`,
    body: ({ text }) => text,
  },
  'left-unanswered': {
    label: '停下时还有话没回',
    description: '一段往来停下或谈完时，同事还有话没人回，内容写是哪几句。',
    title: ({ place }) => `「${place}」停下了，还有话没回`,
    body: ({ text }) => text,
  },
  'not-passed-on': {
    label: '有一句没转告出去',
    description:
      '你换了给它看的工作区，或者原来答话的那段对话归档了，那段对话手里还有一句没说出去，内容写是哪一句。',
    title: ({ place }) => `有一句没转告给「${place}」`,
    body: ({ text }) =>
      `${text}\n\n那边已经换了一段对话在答，这一句它不知道。要让同事知道，请你去说一声。`,
  },
  unsure: {
    label: '不知道发没发出去',
    description: '有一句话查过几回，仍不知道同事收没收到，内容写是哪一句。助理不会再发一遍。',
    title: ({ place }) => `发给「${place}」的一句，不知道发没发出去`,
    body: ({ text }) => `${text}\n\n助理不会再发一遍，请你去 IM 里看一眼。`,
  },
  'not-hearing': {
    label: '收不到消息了',
    description: '有一阵子连不上公司 IM，这期间同事说的话要等连上才看得到。',
    title: ({ place }) => `${place} 连不上，收不到同事的消息了`,
    body: () => '连上之后会补收。要是一直连不上，去「IM」一页看看缺了哪样。',
  },
  late: {
    label: '不在线时有人找',
    description: '电脑没开的时候有同事找过，隔得太久，助理没有直接答，内容写他说了什么。',
    title: ({ place, who }) => {
      if (who === '') return '你不在线时，有几件事找你'
      return place === who
        ? `你不在线时，${who} 找过你`
        : `你不在线时，${who} 在「${place}」里找过你`
    },
    body: owed => `${said(owed)}\n\n要答哪一件，在「IM」页的往来里点「让助理起草」。`,
  },
}

/** What the person hears of the IM where nobody asked them on a card. */
export const IM_NOTICES: SourceDeclaration = {
  name: sourceNameSchema.parse('im.exchanges'),
  label: '公司 IM',
  types: (Object.keys(WORDS) as Kind[]).map((kind): SourceDeclaration['types'][number] => ({
    name: eventTypeNameSchema.parse(kind),
    label: WORDS[kind].label,
    description: WORDS[kind].description,
    kind: { kind: 'event' },
    subject: { presence: 'required', hint: '哪段往来', agent: true },
    subscribable: ['person'],
    nameable: [],
    defaults: { person: 'strong', agent: 'off' },
    external: true,
  })),
}

/** Sent again, a notice is recalled by its identity instead of coming twice. One nobody will take is settled. */
export function createNotices(
  tell: ImHost['tell'],
  sending: () => NotificationSending | undefined,
): Notices {
  return {
    async tell(tenant, owed) {
      const { title, body } = WORDS[owed.kind]
      const answer = await tell(sending(), {
        tenant,
        source: IM_NOTICES.name,
        eventId: owed.id,
        type: owed.kind,
        subject: owed.exchange ?? owed.kind,
        place: null,
        at: owed.at,
        title: title(owed),
        body: body(owed),
        locator: { kind: 'im', ref: owed.exchange ?? '' },
        named: [],
      })
      return answer.kind === 'taken' || answer.kind === 'refused' ? 'settled' : 'unknown'
    },
  }
}
