/** Why a member is not in effect, as the server tells it in English, in the words this page uses. */
const SAID: ReadonlyMap<string, string> = new Map([
  ['it is disabled', '它被禁用了。'],
  ['the clients cannot be read now', '现在读不出各个客户端装了什么。'],
  ['no client is connected to say', '现在没有客户端连着，说不出。'],
  ['the client could not load it', '客户端没能装上它。'],
  ['the app stopped loading it', '应用停止装它了。'],
  ['the client waits for what it lacks', '客户端在等它缺的东西，有了会自己装上。'],
  ['a client has not loaded it yet', '有一个连着的客户端还没有报它装上了。'],
  ['the server side does not load plugins in this build', '这个版本的服务端不装插件。'],
  ['the server has not loaded it yet', '服务端还没有装上它。'],
  ['the server is loading it', '服务端正在装它。'],
])

const BEGUN: readonly (readonly [string, string])[] = [
  ['the server could not load it', '服务端没能装上它。'],
  ['the server waits for ', '服务端在等它缺的东西，有了会自己装上。'],
  [
    'the server stopped loading it',
    '服务端停止装它了：装它或调用它时连着倒了两次。发布新版本，或禁用后再启用。',
  ],
  ['with plugin ', '和另一份插件放在了同一个键上，两份都不算数，用的是自带的。'],
]

const WRITTEN_FOR_PEOPLE = /\p{Script=Han}/u

/** The sentence for a reason: the page's own, one already in Chinese as it came, else null and not shown. */
export function standingWords(says: string): string | null {
  const known = SAID.get(says) ?? BEGUN.find(([start]) => says.startsWith(start))?.[1]
  return known ?? (WRITTEN_FOR_PEOPLE.test(says) ? says : null)
}
