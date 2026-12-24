import { rivalIn } from '@omne-harness/plugin-protocol'

/** Why a member is not in effect, as the server tells it in English, in the words this page uses. */
const SAID: ReadonlyMap<string, string> = new Map([
  ['it is disabled', '它被禁用了。'],
  ['the clients cannot be read now', '现在读不出各个客户端装了什么。'],
  ['no client is connected to say', '现在没有客户端连着，说不出。'],
  ['the app stopped loading it', '应用停止装它了。'],
  ['the client waits for what it lacks', '客户端在等它缺的东西，有了会自己装上。'],
  ['a client has not loaded it yet', '有一个连着的客户端还没有报它装上了。'],
  [
    'no connected client carries this point',
    '连着的客户端里没有一个画这一处：打开画它的那个窗口再看。',
  ],
  ['the server side does not load plugins in this build', '这个版本的服务端不装插件。'],
  ['the server has not loaded it yet', '服务端还没有装上它。'],
  ['the server is loading it', '服务端正在装它。'],
])

const BEGUN: readonly (readonly [string, string])[] = [
  ['the client could not load it', '客户端没能装上它：改好文件再发布一次，或禁用它。'],
  ['the server could not load it', '服务端没能装上它：改好文件再发布一次，或禁用它。'],
  [
    'the server could not put this one',
    '服务端没能放上这一项，这个插件别的部分照常生效：改好这一项再发布一次，或去掉它。',
  ],
  ['the server waits for ', '服务端在等它缺的东西，有了会自己装上。'],
  [
    'the server stopped loading it',
    '服务端停止装它了：装它或调用它时连着倒了两次。发布新版本，或禁用后再启用。',
  ],
]

const CAUSE =
  /^the (?:client|server) could not (?:load it|put this one, and the rest of this plugin is in effect): (.+)$/su

const WAITS_FOR = /^waits for point (\S+), which another plugin declares/u

const WRITTEN_FOR_PEOPLE = /\p{Script=Han}/u

/** The sentence for a reason: the page's own, one already in Chinese as it came, else null and not shown. */
export function standingWords(says: string): string | null {
  const rival = rivalIn(says)
  if (rival !== undefined)
    return `和插件「${rival}」放在了同一处，两份都不生效；禁用或移除其中一份，另一份就生效。`
  const point = WAITS_FOR.exec(says)?.[1]
  if (point !== undefined)
    return `在等拓展点 ${point}：它由别的插件声明，那个插件装上后这一项自己放上；这个插件别的部分照常生效。`
  const known = SAID.get(says) ?? BEGUN.find(([start]) => says.startsWith(start))?.[1]
  return known ?? (WRITTEN_FOR_PEOPLE.test(says) ? says : null)
}

/** The cause a side gave for not loading it, as it gave it: shown under 详情, not in the sentence. */
export const causeOf = (says: string): string | undefined => CAUSE.exec(says)?.[1]
