/** What the sandbox did about a command, as a person reads it, one line each. */
const times = (count: string | undefined) => (count === undefined ? '' : `${count} 次，`)

type Reading = Readonly<{ form: RegExp; say: (found: readonly (string | undefined)[]) => string }>

const quoted = (path = '') => {
  try {
    return String(JSON.parse(path))
  } catch {
    return path
  }
}
const DOING: Readonly<Record<string, string>> = { read: '读', write: '写' }

const READINGS: readonly Reading[] = [
  {
    form: /^sandbox connected: (\S+)(?: \((\d+) times\))? sent_bytes=(\d+) received_bytes=(\d+)$/u,
    say: ([, to, count, sent, received]) =>
      `连了 ${to}（${times(count)}发出 ${sent} 字节，收到 ${received} 字节）`,
  },
  {
    form: /^sandbox open ports of this computer: (.+)$/u,
    say: ([, ports]) => `连得到这台电脑的端口：${ports}`,
  },
  {
    form: /^sandbox let through, but not reached: ([^\s:]+:\d+)/u,
    say: ([, to]) => `放行了 ${to}，但没连上`,
  },
  {
    form: /^sandbox blocked: (read|write) ("(?:[^"\\]|\\.)*")/u,
    say: ([, doing = '', path]) => `拦下：${DOING[doing]} ${quoted(path)}`,
  },
  {
    form: /^sandbox blocked: connect to the socket ("(?:[^"\\]|\\.)*")/u,
    say: ([, path]) => `拦下：连本机套接字 ${quoted(path)}`,
  },
  {
    form: /^sandbox blocked: connect by itself to port (\d+) /u,
    say: ([, port]) => `拦下：不经代理，直接连别的机器的 ${port} 端口`,
  },
  {
    form: /^sandbox blocked: use ([^;]+)/u,
    say: ([, name]) => `拦下：用系统的服务 ${name}`,
  },
  {
    form: /^sandbox blocked: (?:connect to )?(\S+:\d+)(?: \((\d+) times\))?(?:: ((?:没有放行|交给用户决定|没审成)[^；;]*))?/u,
    say: ([, to, count, why]) =>
      `拦下：连 ${to}${count === undefined ? '' : `（${count} 次）`}${why === undefined ? '' : `。${why}`}`,
  },
  {
    form: /^sandbox did not give: (.+) cannot be written here$/u,
    say: ([, root]) => `没给成：写不了 ${root}`,
  },
  { form: /^sandbox did not give: (.+)$/u, say: ([, what]) => `没给成：${what}` },
  { form: /^sandbox: there is more than is listed here$/u, say: () => '还有更多没列出来' },
  {
    form: /^sandbox: this ran in the sandbox, and whether /u,
    say: () => '命令没做成，沙箱拦没拦过什么，没有观察到',
  },
]

/** Of the lines around the output, those of the sandbox. What only tells the agent how to go on is left out. */
export function sandboxLines(around: readonly string[]): readonly string[] {
  return around.flatMap(line => {
    for (const { form, say } of READINGS) {
      const found = form.exec(line)
      if (found !== null) return [say(found)]
    }
    return []
  })
}
