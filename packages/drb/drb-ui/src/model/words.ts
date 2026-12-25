import type {
  DrbActorBody,
  DrbAvailabilityBody,
  DrbBody,
  DrbEntryBody,
  DrbFateBody,
  DrbMemberViewBody,
  DrbOperationBody,
  DrbRefusalBody,
  DrbRemarkBody,
  DrbViewBody,
} from '@omne-harness/drb-protocol'
import type { StateLabel } from '@omne-harness/ui-kit'

export type Standing = DrbViewBody['standing']

/** The word of a standing; in use and awake is the normal one and has none. */
export const STANDING_WORD: Readonly<Record<Standing, StateLabel | null>> = {
  awake: null,
  sleeping: 'asleep',
  released: 'released',
}

export function standingOf(drb: DrbBody): Standing {
  return drb.life.state === 'open' ? drb.life.sleep : 'released'
}

/** How a session is said to a person: by the name the session interface gives it, else as one session, never by its id. */
export type SessionNaming = (session: string) => string
const NAME_LENGTH = 15
const cutName = (name: string): string => {
  const points = [...name]
  return points.length <= NAME_LENGTH ? name : `${points.slice(0, NAME_LENGTH).join('')}…`
}
export type MemberNaming = (path: readonly string[]) => string
export const memberById: MemberNaming = path => path.join('/')
const UNNAMED = '一个会话'
export const sessionById: SessionNaming = () => UNNAMED

export function sessionLines(sessions: readonly string[], say: SessionNaming): readonly string[] {
  const said = [...new Set(sessions)].map(say)
  const named = said.filter(line => line !== UNNAMED)
  const unnamed = said.length - named.length
  if (unnamed === 0) return named
  const rest = unnamed === 1 ? UNNAMED : `${unnamed} 个会话`
  return [...named, named.length === 0 || unnamed === 1 ? rest : `另外 ${rest}`]
}
export function sessionsNamed(names: ReadonlyMap<string, string>): SessionNaming {
  return session => {
    const name = names.get(session)
    return name === undefined ? sessionById(session) : `会话「${cutName(name)}」`
  }
}

export function actorText(actor: DrbActorBody, say: SessionNaming = sessionById): string {
  if (actor.kind === 'person') return '你'
  return actor.kind === 'system' ? '系统' : `agent（${say(actor.consumer)}）`
}

const HAN = /[一-鿿]/u
export const forPeople = (reason: string): string | null => (HAN.test(reason) ? reason : null)
export const unended = (sentence: string): string => sentence.replace(/。$/u, '')

/** What a person reads of an availability besides its state word; a condition, a next step or a reason written for the model is not shown. */
export function availabilityText(availability: DrbAvailabilityBody): string | null {
  switch (availability.state) {
    case 'ready':
      return null
    case 'missing':
      if (!HAN.test(availability.condition)) return '缺条件'
      return HAN.test(availability.next)
        ? `缺 ${availability.condition}：${availability.next}`
        : `缺 ${availability.condition}`
    case 'unavailable':
      return HAN.test(availability.reason) ? `：${availability.reason}` : null
    case 'basis-unavailable':
      if (HAN.test(availability.reason)) return `此刻问不到：${availability.reason}`
      return availability.lastKnown === undefined ? '此刻问不到，稍后再试。' : '此刻问不到'
  }
}

export function changesWord(member: DrbMemberViewBody, followed: boolean): string {
  if (member.changes.state === 'observable') return followed ? '你订着' : '能订'
  return member.changes.state === 'query-only' ? '只能查' : '订不了'
}

type Follows = NonNullable<DrbViewBody['follows']>
export const followedByPerson = (follows: Follows | undefined, member: string): boolean =>
  (follows ?? []).some(
    each =>
      each.recipient.kind === 'person' && each.member?.length === 1 && each.member[0] === member,
  )

const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  'not-found': '找不到这份 DRB：它不在，或已删除。',
  released: '这份 DRB 已经释放，不能再经它做事。',
  'already-released': '它已经释放了。',
  'already-deleted': '它已经删除了。',
  'impact-changed': '影响变了：重新看过再确认。',
  'stale-revision': '它刚被别处改过：重新打开再改。',
  'unknown-member': '这一样成员不在了。',
  'member-not-found': '这一样成员指向的东西不在了，或你看不到它。',
  'too-many-members': '成员太多了：分一部分到另一份 DRB。',
  'too-long': '有一栏写得太长了：写短一些再试。',
  empty: '标题或角色的名字还空着。',
  'out-of-range': '闲置多久之后睡，要在 1 分钟到一年之间。',
  cycle: '这样放会绕成一个圈：去掉其中一份。',
  'unknown-kind': '这一类资源这里认不出。',
  'unknown-operation': '这一样成员做不了这件事。',
  'invalid-operation': '这一样成员做不了这件事。',
  unsupported: '这一样成员现在做不了这件事。',
  'out-of-scope': '超出了这一样成员管的范围。',
  'refused-by-tool': '被拒绝了。',
}

export function refusalText(refusal: DrbRefusalBody): string {
  if (HAN.test(refusal.reason))
    return HAN.test(refusal.next)
      ? `${refusal.reason}。下一步：${refusal.next}`
      : `${refusal.reason}。`
  return REFUSAL_WORDS[refusal.code] ?? '这次没有做成。'
}

const ATTACH_WORDS: Readonly<Record<string, string>> = {
  'not-attached': '它已经不在挂着的几个里',
  'attached-otherwise': '它已经挂着，只是能不能改和这次要的不一样',
  'inside-another': '它是里层的 DRB 带来的，要去那一份里改',
  'no-directory': '它现在没有能用的目录',
  'only-a-person': '只有人能放开',
  'cannot-be-marked': '它只存版本，不能再标成只读',
  'member-not-found': '找不到它，或者没有在它里面工作的权限',
  'not-found': '找不到它，或者没有在它里面工作的权限',
  'too-many-members': '挂得太多了，先拿掉用不着的',
  'request-conflict': '这次的请求和之前的对不上，再做一次',
}
const UNFIT_WORDS: Readonly<Record<string, string>> = {
  'member-not-found': '找不到，或者没有在它里面工作的权限',
  'not-found': '找不到，或者没有在它里面工作的权限',
  'cannot-be-used': '现在用不了',
  'cannot-be-told': '现在核实不了，不等于用不了',
  released: '已经释放了',
  'no-directory': '不是一个能挂的地方',
  'unknown-kind': '不是一个能挂的地方',
  'attached-otherwise': '带了两遍，一遍只读、一遍能写',
}

export function unfitText(code: string, reason: string): string {
  const said = UNFIT_WORDS[code] ?? '现在挂不上'
  const why = forPeople(reason)
  return why === null ? said : `${said}：${unended(why)}`
}

export function attachRefusalText(refusal: DrbRefusalBody | undefined): string {
  if (refusal === undefined) return '这次没有做成'
  const said = forPeople(refusal.reason) === null ? ATTACH_WORDS[refusal.code] : undefined
  return said ?? unended(refusalText(refusal))
}

export function unaskedText(reason: string): string {
  return HAN.test(reason) ? `此刻问不到它是什么：${reason}` : '此刻问不到它是什么，稍后再试。'
}

export function unreadText(reason: string): string {
  return HAN.test(reason) ? `此刻读不到：${reason}` : '此刻读不到，稍后再试。'
}

/** What a refused read draws: the domain's reason and next step, or that it is not there. */
export function refusedText(outcome: string, body: unknown): string {
  if (outcome === 'not-found') return '找不到这份 DRB：它不在，或已删除。'
  const refusal = body as DrbRefusalBody | undefined
  return refusal?.reason === undefined ? '读不了这份 DRB。' : refusalText(refusal)
}

const LIFE_WORDS = {
  created: '建了它',
  adjusted: '调整了它',
  derived: '参考新建了它',
  slept: '让它睡了',
  woke: '叫醒了它',
  released: '释放了它',
  deleted: '删除了它',
} as const

/** What an operation of a member asks for; one not known here is said as an operation, never by its name. */
const OPERATION_WORDS: Readonly<Record<string, string>> = {
  look: '查看',
  'put-in': '往里放东西',
  'take-out': '从里面拿出东西',
  find: '查找',
  list: '列目录',
  read: '读文件',
  create: '新建文件',
  replace: '改写文件',
  keep: '存一版',
  versions: '列出各版',
  show: '查看情况',
  impact: '查看改动的影响',
  publish: '发布新版本',
  enable: '启用',
  disable: '停用',
}

export function operationLabel(operation: DrbOperationBody): string {
  if (Object.hasOwn(OPERATION_WORDS, operation.name)) return OPERATION_WORDS[operation.name]!
  return HAN.test(operation.summary) ? operation.summary : operation.name
}

const PARAMETER_WORDS: Readonly<Record<string, string>> = {
  name: '名字',
  text: '内容',
  path: '路径',
  at: '时刻',
  query: '找什么',
}
export const parameterLabel = (name: string): string =>
  Object.hasOwn(PARAMETER_WORDS, name) ? PARAMETER_WORDS[name]! : name
export const parameterHint = (hint: string): string => (HAN.test(hint) ? hint : '')

const operationText = (operation: string): string =>
  Object.hasOwn(OPERATION_WORDS, operation) ? OPERATION_WORDS[operation]! : '一次操作'

const ENDED = { completed: '处理完了', failed: '处理失败了', cancelled: '处理被取消了' } as const
const SETTLED = { cancelled: '被取消', archived: '会话已归档', frozen: '会话已冻结' } as const

export function fateText(fate: DrbFateBody, say: SessionNaming = sessionById): string {
  switch (fate.kind) {
    case 'waiting':
      return fate.returnedFrom === null ? '在等' : '在等（上一轮没做成）'
    case 'working':
      return fate.session === undefined ? '正在处理' : `在${say(fate.session)} 里接着做`
    case 'ended':
      return ENDED[fate.outcome]
    case 'settled':
      return `没处理就了结了（${SETTLED[fate.by]}）`
    case 'not-taken':
      return '会话没收下'
    case 'absent':
      return '找不到这次接手'
    case 'unavailable':
      return '此刻读不到它的去向'
  }
}

export function fateOpens(
  fate: DrbFateBody | undefined,
  to: string,
): Readonly<{ session: string; run?: string }> | null {
  if (fate?.kind !== 'working' && fate?.kind !== 'ended') return null
  return fate.session === undefined ? { session: to, run: fate.run } : { session: fate.session }
}

export function remarkText(
  remark: DrbRemarkBody,
  say: SessionNaming = sessionById,
  member: MemberNaming = memberById,
): string {
  const where = remark.member === null ? '' : `对成员${member(remark.member)}`
  return `${actorText(remark.by, say)}${where}留了反馈：${remark.words}`
}

/** One line of the record as a person reads it; none for the call an operation led to (the record's bookkeeping). */
export function entryText(
  entry: DrbEntryBody,
  say: SessionNaming = sessionById,
  member: MemberNaming = memberById,
): string | null {
  const { what } = entry
  const who = actorText(entry.by, say)
  switch (what.kind) {
    case 'operation':
      return `${who}经成员${member(what.member)}发起了${operationText(what.operation)}`
    case 'call':
      return null
    case 'no-call':
      return `有一次操作没有发出：${what.reason}`
    case 'handoff':
      return entry.fate === undefined
        ? `${who}请${say(what.to)} 接手`
        : `${who}请${say(what.to)} 接手 · ${fateText(entry.fate, say)}`
    case 'used':
      return entry.by.kind === 'system'
        ? `${say(what.consumer)}开始用它`
        : `${who}让${say(what.consumer)} 用它`
    case 'left':
      return entry.by.kind === 'system'
        ? `${say(what.consumer)}不再用它`
        : `${who}让${say(what.consumer)} 不再用它`
    case 'unsettled-at-release':
      return '释放时有一次调用结局不知道'
    default:
      return `${who}${LIFE_WORDS[what.kind]}`
  }
}
