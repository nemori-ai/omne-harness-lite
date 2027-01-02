import type {
  ImAccountView,
  ImBriefView,
  ImExchangeView,
  ImPlatformView,
} from '@omne-harness/im-protocol'
import type { StateLabel } from '@omne-harness/ui-kit'
import type { Briefs, Connected, ImState, NotWritten, Refused } from './im-driver.ts'
import type { WorkspaceChoice } from './lent.ts'
import type { LookWritten, Missing, Placed, Standing } from './looks.ts'
import type { Replying } from './replying.ts'

type Fault = ImAccountView['faults'][number]

const STANDING: Readonly<Record<NonNullable<ImAccountView['state']>, StateLabel>> = {
  linking: 'connecting',
  linked: 'available',
  away: 'reconnecting',
  fault: 'connection',
  collides: 'attention',
}
export const standingOf = ({ state }: Pick<ImAccountView, 'state'>): StateLabel =>
  STANDING[state ?? 'linking']

const PERSON = 'person'
export function faultText({ kind, what }: Fault, platform: ImPlatformView | undefined): string {
  const title = platform?.title ?? '这一家'
  const key = platform?.keys.find(({ item }) => item === what)?.title ?? what ?? ''
  switch (kind) {
    case 'key-missing':
      return what === PERSON ? '还没填同事怎么称呼你' : `还没填「${key}」`
    case 'key-refused':
      return `${title} 不认「${key}」，请核对后重填`
    case 'permission-missing':
      return `应用少一项权限 ${what ?? ''}，到 ${title} 的应用页补上，再安装一次`
    case 'unreachable':
      return `现在连不上 ${title}，过一会儿会自己再试`
    case 'taken-away':
      return `${title} 的收发现在不在，装回来就会接着连`
  }
}
export const COLLIDES = '这一家开着两份账号，分不清该用哪份，所以都没连。停用一份就好。'

const STOPPED: Readonly<Record<NonNullable<ImExchangeView['why']>, string>> = {
  'no-brief': '代答说明撤了',
  removed: '助理被移出去了',
  'too-many': '一小时里说得太多',
  archived: '问话的那段对话归档了',
  asked: '叫停了',
}
const LATE = '你不在线时来找过，要不要答由你挑'
const UNOPENED = '答话的对话没开成：看看代答说明里给它看的工作区还在不在'
/** Who talks there now. While the assistant does, that is told and no state is: it is as it should be. */
export function talkOf({
  state,
  why,
  answers,
  waiting,
  unopened,
  late,
}: ImExchangeView): Readonly<{ state: StateLabel | null; says: string | null }> {
  switch (state) {
    case 'talking':
      return { state: null, says: answers === 'conversation' ? '你的对话在谈' : '助理在答' }
    case 'taken':
      return { state: 'withYou', says: waiting ? '有新话' : null }
    case 'stopped':
      return {
        state: 'stopped',
        says: late === true ? LATE : unopened === true ? UNOPENED : why && STOPPED[why],
      }
    case 'over':
      return { state: 'ended', says: null }
  }
}
/** Which of the two the person can do there. */
export const moveOf = ({ state }: ImExchangeView): 'take-over' | 'hand-back' =>
  state === 'taken' || state === 'stopped' ? 'hand-back' : 'take-over'

const REFUSED: Readonly<Record<Refused, string>> = {
  'no-brief': '没有代答说明，助理不能替你答这一段。',
  'cause-stands': '停下来的原因还在，先解决它，再交还。',
  gone: '这一段已经不在了。',
  denied: '现在的账户不能这样做。',
  'not-done': '没做成，过一会儿再试。',
  unknown: '不知道做没做成，看看它此刻的样子。',
}
export const refusedText = (why: Refused): string => REFUSED[why]
export const connectedText = ({ kind }: Connected): string | null =>
  kind === 'connected' ? null : REFUSED[kind]
export const placeOf = ({ place, with: name }: Pick<ImExchangeView, 'place' | 'with'>): string =>
  place === 'group' ? `#${name.replace(/^#/u, '')}` : name

const NOT_WRITTEN: Readonly<Record<NotWritten, string>> = {
  changed: '这里的说明在别处改过了，没有动它。看看上面此刻写的，再来一次。',
  empty: '还没写怎样答。',
  'too-long': '写得太长了，没有存上。',
  'no-account': '这一份用的账号已经不在了。',
  'no-workspace': '这个工作区现在打不开，没有存上。换一个，或者什么都不给看。',
  'no-look':
    '单独开的那几样里，有一样此刻开不成：那项服务不在了，或者它的动作改过了。撤掉它，或者重开一次，再保存。',
  denied: REFUSED.denied,
  'not-done': '没存上，过一会儿再试。',
  unknown: '不知道存没存上，看看列表里此刻的样子。',
}
export const notWrittenText = (why: NotWritten): string => NOT_WRITTEN[why]

export function briefPlaceOf(
  { kind, name, workspace, instance }: ImBriefView,
  choices: readonly WorkspaceChoice[],
): Readonly<{ title: string; shows: string }> {
  const shown = choices.find(each => each.workspace === workspace && each.instance === instance)
  return {
    title: placeOf({ place: kind, with: name }),
    shows:
      workspace === null
        ? '不给它看文件'
        : shown === undefined
          ? '给它看的工作区现在读不到'
          : `给它看「${shown.label}」`,
  }
}
/** What the person has to know before they let anybody be answered in their name. */
export function briefTerms(
  { model }: Pick<Briefs, 'model'>,
  { platforms }: Pick<ImState, 'platforms'>,
): readonly string[] {
  const deaf = platforms.filter(each => each.deaf === true).map(({ title }) => title)
  return [
    '同事在群里点名助理，或者私聊它，它照这里写的答。没写到的，只告诉你有人找。',
    `同事的话，连同给它看的材料，都会发给${model === null ? '你选的那个模型' : `你选的模型 ${model}`}。`,
    ...(deaf.length === 0
      ? []
      : [
          `${deaf.join('、')} 的群里，没点名助理的话它收不到：同事追问要再点一次名；你自己插了话它也不知道，要它停，点下面的「接手」。`,
        ]),
  ]
}
export function replyingText(replying: Replying | null): string {
  if (replying === null) return '现在读不到许不许它自己回。'
  if (replying.isBarred) return '设置里不许它自己回，每一句都先给你看。'
  return replying.isOn
    ? '不先给你看。有公司外的人、认不出的人，或是你不在时来的旧话，还是先给你看。'
    : '每一句先给你看，你放行才发。'
}

/** Where what colleagues want made is made, for the switch in the note. */
export const madeThereText = (isThere: boolean): string =>
  isThere
    ? '同事要的活就在这里面做，没给你看过的也会落在里面；做着的时候，答话都先给你看。'
    : '同事要的活另开一份副本做，你放行交出去之后才合进来。'

export const WAYS: Readonly<Record<Placed['how'], string>> = {
  fixed: '写死',
  asks: '让它填',
  none: '不给',
}
export const LOOK_TERMS =
  '挑只查、不改东西的动作。它自己说「只查不改」不算数，由你认。同事问得出来的，就是它交回的那几样：想让人只看忙闲，就挑只交回几点被占的；会带出标题、地点的，别开。'
export const GIVES_UNSAID =
  '它没写会交回什么。先在自己的对话里让助理用它查一次，看清楚交回来的每一样，再决定开不开。'
const ANYTHING = '.*'
/** One thing it may give back; where the service does not say what stands in it, that is said. */
export const givenText = (field: string, says: string): string =>
  field.endsWith(ANYTHING)
    ? `${field.slice(0, -ANYTHING.length) || '整个结果'} 里别的什么都可能有，它没写`
    : says === ''
      ? field
      : `${field}：${says}`
const MISSING: Readonly<Record<Exclude<Missing['kind'], 'unfilled'>, string>> = {
  unnamed: '给它起个名字，例如「看忙闲」。',
  'long-name': '名字太长，四十个字以内。',
  'same-name': '这一份里已经有叫这个名字的了。',
}
export const missingText = (missing: Missing): string =>
  missing.kind === 'unfilled'
    ? `「${missing.field.field}」要写死，就得写上合适的内容；想让它每次填，改成「让它填」。`
    : MISSING[missing.kind]
const STANDS: Readonly<Record<Standing, string | null>> = {
  stands: null,
  away: '这项服务现在读不到，同事问起来会说查不了。',
  changed: '那边改过这个动作，现在不查了。看看它此刻交回什么，再重开一次。',
  gone: '那边没有这个动作了，或者服务撤掉了，现在不查了。',
}
export const standingText = (standing: Standing): string | null => STANDS[standing]
/** What one look asks, for the person who opened it to check at a glance. */
export const lookText = ({ fixed, asks }: Pick<LookWritten, 'fixed' | 'asks'>): string =>
  [
    ...fixed.map(({ field, value }) => `${field} 写死为 ${value}`),
    ...(asks.length === 0 ? [] : [`${asks.join('、')} 由它每次填`]),
  ].join('；')
export function lookingText(looking: Replying | null): string {
  if (looking === null) return '现在读不到许不许它自己查。'
  if (looking.isBarred) return '设置里不许替同事查。'
  return looking.isOn
    ? '同事问起就查，不先问你。'
    : '要先问你。开着「替我审」时多半不会放，它会改来问你。'
}
