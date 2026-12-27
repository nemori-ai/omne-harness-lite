import type { MemberAct, MemberActed, MemberActEnd } from '@omne-harness/agent-contract'
import { because, type CheckEnd, type CheckWanted } from '@omne-harness/workspace-contract'

const TAIL_KEPT = 4_000

export type CheckGoesOn =
  | Readonly<{ kind: 'act'; act: MemberAct }>
  | Readonly<{ kind: 'ended'; end: CheckEnd; isPrepared: boolean }>

type Ran = Extract<MemberActEnd, { kind: 'ran' }>
type NoEnd = 'not-allowed' | 'timed-out' | 'end-not-known' | 'not-run-to-its-end'
type CommandEnd =
  | Readonly<{ kind: 'exit'; code: number; brief: string | null; said: string }>
  | Readonly<{ kind: 'none'; word: NoEnd; about: string }>

const run = (key: string, script: string, intent: string, wanted: CheckWanted): MemberAct => ({
  key,
  use: 'run',
  tool: 'Shell',
  arguments: { command: 'execute', intent, params: { script, cwd: wanted.directory } },
  withinMs: wanted.timeoutMs,
})

const ENDED_WITH = /^completed exit=(\{[^}\n]*\})/mu
/** Of a run that printed more than is kept, only its words tell how it ended. */
function exitCodeOf({ text, data }: Ran): number | null {
  const { exit_code: told } = (data ?? {}) as Readonly<{ exit_code?: unknown }>
  if (typeof told === 'number') return told
  const [, exit] = ENDED_WITH.exec(text) ?? []
  const { code } = (exit === undefined ? {} : JSON.parse(exit)) as Readonly<{ code?: unknown }>
  return typeof code === 'number' ? code : null
}

function printed({ text, data }: Ran): string {
  const { stdout, stderr } = (data ?? {}) as Readonly<{ stdout?: unknown; stderr?: unknown }>
  const streams = [stdout, stderr].filter(each => typeof each === 'string')
  const said = streams.length === 0 ? text : streams.map(each => each.trimEnd()).join('\n')
  return said.trim().slice(-TAIL_KEPT)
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
      const said = printed(end)
      const code = exitCodeOf(end)
      if (code !== null) return { kind: 'exit', code, brief: end.brief, said }
      return { kind: 'none', word: 'not-run-to-its-end', about: said }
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
          : because('prepare-exit', `${String(prepared.code)}: ${prepared.said}`)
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
