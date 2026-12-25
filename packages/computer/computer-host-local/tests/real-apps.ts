import { execFileSync } from 'node:child_process'

export const pidsOf = (name: string): readonly number[] => {
  try {
    const told = execFileSync('/usr/bin/pgrep', ['-x', name], { encoding: 'utf8' })
    return told.trim().split('\n').map(Number)
  } catch {
    return []
  }
}
const started: string[] = []
/** Only what a test started is ended; with one of the person open there is nothing to try. */
export const mayTry = (name: string): boolean => {
  if (pidsOf(name).length > 0) return false
  started.push(name)
  return true
}
export const endStarted = (): void => {
  for (const pid of started.splice(0).flatMap(pidsOf)) process.kill(pid, 'SIGTERM')
}
