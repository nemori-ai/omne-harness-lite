/** A reason the server wrote for the machine, said in the person's words; the original goes under 详情. */
export type Reason = Readonly<{ said: string; raw: string }>

const ITEM: Readonly<Record<string, string>> = {
  address: '连接目标',
  credential: '凭据',
  'connection timeout': '连接超时',
}

const itemOf = (match: RegExpMatchArray): string => ITEM[match[1] ?? ''] ?? ''

const REJECTED = '凭据被对方拒绝：在下面「凭据」一行换一个对的，OAuth 的接入点重新连接'

const EXACT: Readonly<Record<string, string>> = {
  'the endpoint could not be reached': '连不上它的地址',
  'the endpoint requires an authorization this version cannot give':
    '对方要求的授权方式这一版给不了',
  'the credential of the endpoint is not usable': '凭据用不了',
  'the credential of the endpoint could not be read': '凭据读不出',
  'the endpoint is not available to this caller': '这个接入点对你不可用',
  'the endpoint is disabled': '这个接入点禁用了',
  'whether the endpoint may be used could not be read': '读不出它能不能用',
  'the endpoint did not answer': '对方没有应答',
  'this call is already in flight': '同一次调用还在进行',
  'the call was cancelled before it was sent': '还没发出就取消了',
  'the endpoint does not offer this action now': '对方现在不提供这个动作',
  'the actions of the endpoint could not be listed': '动作清单没取全',
}

const PATTERNS: readonly (readonly [RegExp, (match: RegExpMatchArray) => string])[] = [
  [
    /^the (address|credential|connection timeout) of the endpoint is not set$/u,
    match => `还没有${itemOf(match)}：在下面「${itemOf(match)}」一行填上`,
  ],
  [
    /^the (address|credential|connection timeout) of the endpoint is not valid$/u,
    match => `「${itemOf(match)}」的配值不对：在下面那一行改`,
  ],
  [/^the credential of the endpoint was rejected/u, () => REJECTED],
  [
    /^the endpoint answered with an error \(code (-?\d+)\)/u,
    match => `对方答了错误（代码 ${match[1] ?? ''}）`,
  ],
  [/^the endpoint answered something that could not be read/u, () => '对方答的内容读不懂'],
  [/^the definition of the action changed/u, () => '这个动作的定义变了，重新读一次再调'],
  [/^the listing of the actions of the endpoint was not complete/u, () => '动作清单没列全'],
]

/** The reason in Chinese; one this page does not know is said as such, never shown in English. */
export function reasonOf(raw: string): Reason {
  const exact = EXACT[raw]
  if (exact !== undefined) return { said: exact, raw }
  for (const [pattern, say] of PATTERNS) {
    const match = raw.match(pattern)
    if (match !== null) return { said: say(match), raw }
  }
  return { said: /[一-鿿]/u.test(raw) ? raw : '对方给的原因见详情', raw }
}
