import type { ImAccountView, ImExchangeView, ImPlatformView } from '@omne-harness/im-protocol'
import type { StateLabel } from '@omne-harness/ui-kit'
import type { Connected, Refused } from './im-driver.ts'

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
