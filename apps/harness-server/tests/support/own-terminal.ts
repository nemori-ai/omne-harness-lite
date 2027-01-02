import { spawn, type ChildProcess } from 'node:child_process'

const quoted = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`
const LEFT = /\nleft the terminal (\d+)\n/u

/** Starts a command at the head of a terminal of its own, as a person does: what is typed there reaches every process of
 *  its foreground group. `script` does not read from the socket node gives a child, so `cat` stands between them. */
export function inOwnTerminal(
  command: readonly string[],
  options: Readonly<{ cwd: string; env: NodeJS.ProcessEnv }>,
): Readonly<{ child: ChildProcess; ended: Promise<number>; type(text: string): void }> {
  const line = command.map(quoted).join(' ')
  const args =
    process.platform === 'darwin' ? `-q /dev/null ${line}` : `-qec ${quoted(line)} /dev/null`
  const shell = `cat | { script ${args}; printf '\\nleft the terminal %s\\n' "$?"; }`
  const child = spawn('/bin/sh', ['-c', shell], {
    ...options,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let said = ''
  const ended = new Promise<number>(resolve => {
    child.stdout.on('data', (chunk: Buffer) => {
      said = (said + chunk.toString('utf8')).slice(-4096)
      const code = LEFT.exec(said)?.[1]
      if (code === undefined) return
      child.stdin.end()
      resolve(Number(code))
    })
  })
  return { child, ended, type: text => void child.stdin.write(text) }
}
