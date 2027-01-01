import { definePart } from '@omne-harness/shell-contract'

const at = (name: string, label: string, summary: string, within: string, when?: string) =>
  definePart({
    name,
    label,
    summary,
    within,
    depths: ['tokens', 'style'],
    ...(when === undefined ? {} : { when }),
  })

export const imPage = at(
  'im.page',
  'IM 页',
  '公司 IM：接上账号，看助理在跟谁谈，接手与交还',
  'shell.workspace.page',
)
export const imAccount = at('im.account', '一个账号', '哪一家、连着没有、还缺什么', 'im.page')
export const imOwnAccount = at(
  'im.own-account',
  '你自己的账号',
  '绑没绑、绑定码、解绑',
  'im.account',
  '账号连着、那一家认得出本人时',
)
export const imExchanges = at('im.exchanges', '往来', '助理在 IM 里跟谁谈过', 'im.page')
export const imExchange = at(
  'im.exchange',
  '一段往来',
  '跟谁、此刻谁在谈、最近一句是什么时候',
  'im.exchanges',
  '有往来时',
)

export const imParts = [imPage, imAccount, imOwnAccount, imExchanges, imExchange] as const
