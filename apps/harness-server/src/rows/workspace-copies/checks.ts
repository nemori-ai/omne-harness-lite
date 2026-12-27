import { stripVTControlCharacters } from 'node:util'
import type { MemberAct, MemberActed, MemberActEnd } from '@omne-harness/agent-contract'
import { readShellText } from '@omne-harness/tool-definitions'
import { because, type CheckEnd, type CheckWanted } from '@omne-harness/workspace-contract'

const TAIL_KEPT = 4_000
const BRIEF_KEPT = 200

export type CheckGoesOn =
  | Readonly<{ kind: 'act'; act: MemberAct }>
  | Readonly<{ kind: 'ended'; end: CheckEnd; isPrepared: boolean }>

type Ran = Extract<MemberActEnd, { kind: 'ran' }>
type NoEnd = 'not-allowed' | 'timed-out' | 'end-not-known' | 'not-run-to-its-end'
type CommandEnd =
  | Readonly<{ kind: 'exit'; code: number; brief: string | null; said: string | null }>
  | Readonly<{ kind: 'none'; word: NoEnd; about: string }>

const run = (key: string, script: string, intent: string, wanted: CheckWanted): MemberAct => ({
  key,
  use: 'run',
  tool: 'Shell',
  arguments: { command: 'execute', intent, params: { script, cwd: wanted.directory } },
  withinMs: wanted.timeoutMs,
})

const VISIBLE = /[^\p{C}\p{Z}]/u
/** The last line with anything in it, for whoever is told in one line what it came to. */
function lastLine(said: string | null): string | null {
  const line = (said ?? '')
    .split('\n')
    .findLast(each => VISIBLE.test(each))
    ?.trim()
  return line === undefined ? null : [...line].slice(0, BRIEF_KEPT).join('')
}

function printed({ text, data }: Ran): Readonly<{ code: number | null; said: string | null }> {
  const { exitCode, printed: told } = readShellText(text)
  const { stdout, stderr, exit_code: code } = (data ?? {}) as Readonly<Record<string, unknown>>
  const streams = [stdout, stderr].flatMap(each => (typeof each === 'string' ? [each.trim()] : []))
  const said = streams.length === 0 ? told : streams.filter(each => each !== '').join('\n')
  return {
    code: typeof code === 'number' ? code : exitCode,
    said: said === null ? null : stripVTControlCharacters(said).trim().slice(-TAIL_KEPT),
  }
}

function endOf(end: MemberActEnd, timeoutMs: number): CommandEnd {
  switch (end.kind) {
    case 'allowed':
      return { kind: 'none', word: 'end-not-known', about: '' }
    case 'denied':
      return { kind: 'none', word: 'not-allowed', about: end.reason }
    case 'no-result':
      return { kind: 'none', word: 'end-not-known', about: end.reason }
    case 'ran': {
      if (end.withdrawn === true)
        return { kind: 'none', word: 'timed-out', about: String(timeoutMs / 1_000) }
      const { code, said } = printed(end)
      if (code !== null) return { kind: 'exit', code, brief: end.brief ?? lastLine(said), said }
      return { kind: 'none', word: 'not-run-to-its-end', about: said ?? '' }
    }
  }
}

/** What the session does next for a check that is wanted: runs a command in the copy as any other of its own, or tells what came of them. */
export function goOnWithCheck(wanted: CheckWanted, acted: readonly MemberActed[]): CheckGoesOn {
  const { id, prepare, command, timeoutMs } = wanted
  const [preparing, checking] = [`${id}/prepare`, `${id}/check`]
  const came = (key: string) => {
    const done = acted.find(({ act }) => act.key === key)
    return done === undefined ? null : endOf(done.end, timeoutMs)
  }
  if (prepare !== null) {
    const prepared = came(preparing)
    if (prepared === null) {
      const intent = 'prepare the copy: what the project depends on changed'
      return { kind: 'act', act: run(preparing, prepare, intent, wanted) }
    }
    if (prepared.kind === 'none' || prepared.code !== 0) {
      const reason =
        prepared.kind === 'none'
          ? because(`prepare-${prepared.word}`, prepared.about)
          : because('prepare-exit', `${String(prepared.code)}: ${prepared.said ?? ''}`)
      return { kind: 'ended', end: { kind: 'unchecked', reason }, isPrepared: false }
    }
  }
  const checked = came(checking)
  if (checked === null)
    return { kind: 'act', act: run(checking, command, 'check the work before it lands', wanted) }
  const isPrepared = prepare !== null
  if (checked.kind === 'none')
    return {
      kind: 'ended',
      end: { kind: 'unchecked', reason: because(checked.word, checked.about) },
      isPrepared,
    }
  const { code, brief, said } = checked
  if (code === 0) return { kind: 'ended', end: { kind: 'passed' }, isPrepared }
  return { kind: 'ended', end: { kind: 'failed', brief, said }, isPrepared }
}
