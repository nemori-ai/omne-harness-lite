/** Why, as a person reads it. `raw`: what a program, git or an agent said of it, as it was: for whoever asks to see it. */
export type ReasonSaid = Readonly<{ words: string | null; raw: string | null }>

type Say = (about: string) => ReasonSaid
const only =
  (words: string): Say =>
  () => ({ words, raw: null })
const named =
  (words: (about: string) => string): Say =>
  about => ({ words: words(about), raw: null })
const quoting =
  (words: string): Say =>
  about => ({ words, raw: about === '' ? null : about })

const NOT_READABLE: Readonly<Record<string, string>> = {
  link: '它是一个链接，这里不跟进去',
  'too-large': '它太大了，读不过来',
}

const SAYS = {
  'git-missing': quoting('服务所在的机器上没有装 Git'),
  'git-too-old': quoting('服务所在的机器上的 Git 太旧'),
  'no-commit-yet': only('仓库里还没有提交过'),
  'other-repositories': named(about => `目录里还有别的仓库：${about}`),
  'left-out-not-known': only('认不出它里面哪些文件不该带出去，例如 .env，所以什么都没存、也没合'),
  'same-name-on-disk': named(about => `这块盘分不开只差大小写的名字：${about}`),
  'name-not-text': named(about =>
    about === '' || about === '?' ? '有个文件名认不出来' : `有个文件名认不出来：${about}`,
  ),
  'not-a-place': named(about => `不能往这里写：${about}`),
  'root-not-in-copy': named(about => `它要用的目录没有带进来：${about}`),
  'checkpoint-gone': only('当时存下的那一份已经不在了'),
  'copy-gone': only('它的那一份目录不在了'),
  'kept-nothing': only('当时没有留下底子，比不出改了什么'),
  'kept-no-more': only('过了保留期，那时的内容已经清掉了'),
  'not-on-record': only('当时的原因没有记下来'),
  'another-not-built': only('一起派出去的另一份没建成，这一份也跟着撤了'),
  stopped: only('建到一半被取消了'),
  'store-away': only('存着各份底子的地方现在读不到'),
  'not-json': named(about => `第 ${about} 行写得不对`),
  'wrong-value': quoting('里面有一项写得不对'),
  'not-readable': named(about => NOT_READABLE[about] ?? '现在读不出来'),
  'not-allowed': quoting('没有许可跑检查'),
  'timed-out': named(about => `检查跑了 ${about} 秒还没跑完`),
  'end-not-known': quoting('不知道检查跑完没有'),
  'not-run-to-its-end': quoting('检查没有跑到头'),
  'prepare-exit': about => {
    const [, code = '', raw = ''] = /^(-?\d+): ?([^]*)$/u.exec(about) ?? []
    const words = code === '' ? '检查之前的准备没做成' : `检查之前的准备没做成，退出码 ${code}`
    return { words, raw: (code === '' ? about : raw) || null }
  },
  'prepare-not-allowed': quoting('没有许可做检查之前的准备'),
  'prepare-timed-out': named(about => `检查之前的准备做了 ${about} 秒还没做完`),
  'prepare-end-not-known': quoting('不知道检查之前的准备做完没有'),
  'prepare-not-run-to-its-end': quoting('检查之前的准备没有做到头'),
  said: about => ({ words: null, raw: about === '' ? null : about }),
} as const satisfies Readonly<Record<string, Say>>

export type ReasonWord = keyof typeof SAYS

const isKnown = (word: string): word is ReasonWord => Object.hasOwn(SAYS, word)

export function reasonSaid(reason: string): ReasonSaid {
  const [, word = '', about = ''] = /^([a-z-]+)(?:: ?([^]*))?$/u.exec(reason) ?? []
  return isKnown(word) ? SAYS[word](about.trimStart()) : SAYS.said(reason)
}

export const withReason = (words: string, reason: string): string => {
  const said = reasonSaid(reason).words
  return said === null ? words : `${words}：${said}`
}
