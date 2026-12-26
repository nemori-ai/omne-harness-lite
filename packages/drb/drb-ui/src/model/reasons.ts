import type { DrbRefusalBody } from '@omne-harness/drb-protocol'

export const NOT_GIVEN = '原因没有给出'
const NOT_KNOWN = '给了原因，这里认不出'
const GONE = '它的目录不在了'
const NOT_SEEN = '找不到，或者没有在它里面工作的权限'

/** Why an instance is not available, by the code its keeper gives. */
const INSTANCE_WORDS: Readonly<Record<string, string>> = {
  missing: GONE,
  'not-found': GONE,
  gone: '这个工作区已经不在了',
  replaced: '那里已经换成了别的目录',
  'not-the-same-resource': '那里已经换成了别的目录',
  'not-recognised': '那里已经不是这一种工作区',
  'type-unknown': '这里认不出这一种工作区',
  'no-access': '服务没有读它的权限',
  'not-a-directory': '那里不是一个目录',
  'not-the-real-path': '它的路径经过一个链接，这里不跟进去',
  occupied: '这个目录已经属于另一个工作区',
}
const SESSION_WORDS: Readonly<Record<string, string>> = {
  archived: '会话已归档',
  frozen: '会话已冻结',
  denied: '没有权限',
  invalid: '会话没有接受',
}

type Rule = readonly [RegExp, (...found: string[]) => string | null]
/** The reasons DRB and the kinds of resource write for the model, each as a person reads it. */
const RULES: readonly Rule[] = [
  [/^it cannot be (?:used|told) now: (.*)$/su, inner => reasonSaid(inner!)],
  [/^member \d+ .* cannot be checked now: (.*)$/su, inner => reasonSaid(inner!)],
  [/^the instance is not available: ([a-z-]+)/u, code => INSTANCE_WORDS[code!] ?? null],
  [
    /goes through a link, which is not followed; it leads to (.*): attach that one$/su,
    to => `它的路径经过一个链接，这里不跟进去。它指向 ${to!}，可以挂那一个`,
  ],
  [/goes through a link, which is not followed$/u, () => '它的路径经过一个链接，这里不跟进去'],
  [/, or you may not see it$/u, () => NOT_SEEN],
  [/^no workspace is named so$/u, () => NOT_SEEN],
  [/^[\w ]+ could not be asked: /u, () => '现在问不到它'],
  [/^the DRB it is in was released/u, () => '它所在的那份 DRB 已经释放'],
  [/^this DRB was released/u, () => '这份 DRB 已经释放'],
  [/^this DRB is no longer there|^it is gone$/u, () => '那份 DRB 已经不在了'],
  [/ (?:gave|gives) no directory/u, () => '它没有给出目录'],
  [/^the session answered ([a-z-]+)$/u, kind => SESSION_WORDS[kind!] ?? null],
]

const unended = (sentence: string): string => sentence.replace(/。$/u, '')

/** A reason as a person reads it; null for one that is not known here. One written for a person starts so: a path in Chinese makes no sentence of it. */
function reasonSaid(reason: string): string | null {
  if (/^[一-鿿「《（]/u.test(reason)) return unended(reason)
  for (const [form, said] of RULES) {
    const found = form.exec(reason)
    if (found !== null) return said(...found.slice(1))
  }
  return null
}

export function reasonText(reason: string): string {
  return reasonSaid(reason) ?? (reason.trim() === '' ? NOT_GIVEN : NOT_KNOWN)
}

const NO_LOOP = '这样挂会绕成一个圈'
const ATTACH_WORDS: Readonly<Record<string, string>> = {
  'not-attached': '它已经不在挂着的几个里',
  'already-attached': '它已经挂着',
  'attached-otherwise': '它已经挂着，只是能不能改和这次要的不一样',
  'inside-another': '它是里层的 DRB 带来的，要去那一份里改',
  'no-directory': '它现在没有能用的目录',
  'only-a-person': '只有人能放开',
  'only-for-another': '这份 DRB 是只给另一个会话的',
  'cannot-be-marked': '它只存版本，不能再标成只读',
  'member-not-found': '找不到它，或者没有在它里面工作的权限',
  'not-found': '找不到它，或者没有在它里面工作的权限',
  'nothing-to-attach': '没有给出要挂哪一个',
  'too-many-members': '挂得太多了，先拿掉用不着的',
  'too-long': '有一处写得太长',
  'request-conflict': '这次的请求和之前的对不上，再做一次',
  'changed-since': '刚才别处改过，再看一眼',
  'stale-revision': '刚才别处改过，再看一眼',
  'impact-changed': '刚才别处改过，再看一眼',
  released: '这份 DRB 已经释放',
  cycle: NO_LOOP,
  'unknown-kind': '这里认不出这一类东西',
  'invalid-operation': '服务认不出这次的请求',
  unsupported: '服务还做不了这件事',
  'cannot-be-used': '现在用不了',
  'cannot-be-told': '现在核实不了，不等于用不了',
}
/** Said after the name of the one it is about. */
const UNFIT_WORDS: Readonly<Record<string, string>> = {
  ...ATTACH_WORDS,
  'member-not-found': NOT_SEEN,
  'not-found': NOT_SEEN,
  released: '已经释放了',
  'no-directory': '不是一个能挂的地方',
  'unknown-kind': '不是一个能挂的地方',
  'attached-otherwise': '带了两遍，一遍只读、一遍能写',
}
/** What these say is not all of it: the reason tells which. */
const OPEN: ReadonlySet<string> = new Set(['cannot-be-used', 'cannot-be-told'])

function said(words: Readonly<Record<string, string>>, code: string, reason: string): string {
  const known = Object.hasOwn(words, code) ? words[code]! : null
  if (known === null) return reasonText(reason)
  const why = OPEN.has(code) ? reasonSaid(reason) : null
  return why === null ? known : `${known}：${why}`
}

export const unfitText = (code: string, reason: string): string => said(UNFIT_WORDS, code, reason)

export function attachRefusalText(refusal: DrbRefusalBody | undefined): string {
  return refusal === undefined ? NOT_GIVEN : said(ATTACH_WORDS, refusal.code, refusal.reason)
}
