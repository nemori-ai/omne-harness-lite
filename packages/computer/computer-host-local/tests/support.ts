import { connect, type Socket } from 'node:net'
import { Helper, PROTOCOL } from '../src/index.ts'

type Ask = Readonly<{ ask: number; do: string }> & Readonly<Record<string, unknown>>
/** What the pretended helper does when asked: an answer, bytes with it, or one of the ways to let a caller down. */
export type Played =
  | Readonly<{ answer: unknown; bytes?: Uint8Array }>
  | Readonly<{ failed: string }>
  | 'silent'
  /** Says nothing, not even that it is there. */
  | 'deaf'
  | 'gone'
  | 'nonsense'

export type Play = (ask: Ask) => Played

/** Speaks the protocol from inside the test, in place of the native program. */
export function played(
  play: Play,
  {
    token: named,
    protocol = PROTOCOL,
    boxed,
    ...options
  }: Readonly<{
    token?: string
    protocol?: number
    idleMs?: number
    boxed?: readonly string[]
  }> = {},
) {
  const starts: Socket[] = []
  const lines: string[] = []
  const helper = new Helper({
    readyMs: 300,
    probeMs: 100,
    ...options,
    log: line => void lines.push(line),
    async launch(path, token) {
      const socket = connect(path)
      starts.push(socket)
      socket.on('error', () => undefined)
      const say = (line: object) => socket.write(`${JSON.stringify(line)}\n`)
      let heard = ''
      socket.on('data', chunk => {
        heard += String(chunk)
        const asks = heard.split('\n')
        heard = asks.pop()!
        for (const text of asks) {
          const ask = JSON.parse(text) as Ask
          const what = play(ask)
          if (what === 'deaf') continue
          if (ask.do === 'ping') say({ ask: ask.ask, answer: null })
          if (ask.do === 'ping' || what === 'silent') continue
          if (what === 'gone') return void socket.destroy()
          if (what === 'nonsense') return void socket.write('{"ask": Rosebud\n')
          if ('failed' in what) say({ ask: ask.ask, ...what })
          else {
            const { answer, bytes } = what
            say({ ask: ask.ask, answer, ...(bytes && { bytes: bytes.length }) })
            if (bytes !== undefined) socket.write(bytes)
          }
        }
      })
      say({ event: 'ready', protocol, token: named ?? token, ...(boxed && { boxed }) })
    },
  })
  /** What it says of its own accord. */
  const says = (line: object) => starts.at(-1)!.write(`${JSON.stringify(line)}\n`)
  return { helper, starts, lines, says }
}
