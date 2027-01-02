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
  '公司 IM：接上账号，写代答说明，看助理在跟谁谈，接手与交还',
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
export const imBriefs = at('im.briefs', '代答说明', '谁来找时照什么答，给它看什么', 'im.page')
export const imBrief = at(
  'im.brief',
  '一份代答说明',
  '哪个群或哪位同事、给看的工作区、自己回不回',
  'im.briefs',
  '写过代答说明时',
)
export const imBriefForm = at(
  'im.brief-form',
  '写代答说明',
  '找群或人、怎样答、给它看哪个工作区',
  'im.briefs',
  '在写或在改时',
)
export const imLookForm = at(
  'im.look-form',
  '开一样给同事查',
  '挑哪个动作、它会交回什么、哪几格写死、哪几格让它填',
  'im.brief-form',
  '在开一样时',
)
export const imExchanges = at('im.exchanges', '往来', '助理在 IM 里跟谁谈过', 'im.page')
export const imExchange = at(
  'im.exchange',
  '一段往来',
  '跟谁、此刻谁在谈、最近一句是什么时候',
  'im.exchanges',
  '有往来时',
)

export const imParts = [
  imPage,
  imAccount,
  imOwnAccount,
  imBriefs,
  imBrief,
  imBriefForm,
  imLookForm,
  imExchanges,
  imExchange,
] as const
