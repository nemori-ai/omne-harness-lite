import { formatBytes, type StateLabel } from '@omne-harness/ui-kit'
import type {
  WorkspaceCopyClashBody,
  WorkspaceCopyMarkBody,
  WorkspaceCopyReworkBody,
  WorkspaceCopyStageBody,
  WorkspaceCopyStopBody,
  WorkspaceFilesNamedBody,
  WorkspaceLandingBody,
  WorkspaceWhoseBody,
} from '@omne-harness/workspace-protocol'
import { reasonSaid, withReason } from './reasons.ts'

type By = readonly WorkspaceWhoseBody[]
type Clash = Pick<WorkspaceCopyClashBody, 'path' | 'how' | 'with'> &
  Readonly<{ lines: readonly number[] }>
type NotWrittenStop = Extract<WorkspaceCopyStopBody, { files: readonly unknown[] }>
type NotWritten = NotWrittenStop['files'][number]['why']

export const NAMED = 3
export const ANOTHER = '另一位参与者'

const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** Each by the last part of its path, and those that would read the same by all of it. */
export function shortNames(paths: readonly string[]): readonly string[] {
  const names = paths.map(lastPart)
  return paths.map((path, at) => {
    const name = names[at] ?? path
    return names.indexOf(name) === names.lastIndexOf(name) ? name : path
  })
}

export function filesWords({ count, first }: WorkspaceFilesNamedBody): string {
  const shown = shortNames(first.slice(0, NAMED)).join('、')
  return count > Math.min(first.length, NAMED) ? `${shown} 等 ${String(count)} 个文件` : shown
}

export function whoseWords(by: By): string | null {
  const names = by.map(each => (each.kind === 'named' ? each.name : ANOTHER))
  return names.length === 0 ? null : [...new Set(names)].join('、')
}

const HOW_CLASHING = {
  'gone-and-changed': '一边删了，一边改了',
  'whole-file': '两边都换过，不能按行合',
  'file-and-directory': '一边是文件，一边是目录',
} as const satisfies Record<Exclude<Clash['how'], 'same-lines'>, string>

export const clashKindWords = (how: Clash['how']): string | null =>
  how === 'same-lines' ? null : HOW_CLASHING[how]

const lineWords = (lines: readonly number[]): string =>
  lines.length === 0 ? ' ' : ` 第 ${lines.join('、')} 行`

function clashWords({ path, how, lines, with: by }: Clash, isMet: boolean): string {
  const who = whoseWords(by) ?? '别处的改动'
  const file = lastPart(path)
  if (how === 'same-lines')
    return isMet
      ? `${file}${lineWords(lines)}和${who}撞上了`
      : `${file}${lineWords(lines)}撞着${who}`
  return `${file} ${HOW_CLASHING[how]}，另一边是${who}`
}

const further = (count: number): string => (count > 1 ? `，还有 ${String(count - 1)} 处` : '')

export function reworkWords(why: WorkspaceCopyReworkBody): string {
  switch (why.kind) {
    case 'clashing': {
      const [first] = why.clashes
      return first === undefined
        ? `有 ${String(why.count)} 处撞上了`
        : `${clashWords(first, true)}${further(why.count)}`
    }
    case 'markers-left':
      return `${filesWords(why.files)} 里还有没解完的冲突`
    case 'still-changing':
      return `还有程序在写 ${filesWords(why.files)}`
    case 'brought-in':
      return `${whoseWords(why.by) ?? '别处'}改的 ${filesWords(why.files)} 带进来了，要再看一遍`
    case 'check-failed':
      if (why.brief !== null && why.brief !== '') return `检查没过：${why.brief}`
      return why.said === null ? '检查没过，它打印了什么没有拿到' : '检查没过'
    case 'unchecked':
      return withReason('没验成', why.reason)
    case 'settings-unreadable':
      return withReason(`${why.file} 现在读不出，没法验`, why.reason)
  }
}

/** What was printed, or said by a program, where a line was sent back: too long for its row. */
function rawOfRework(why: WorkspaceCopyReworkBody): string | null {
  switch (why.kind) {
    case 'check-failed':
      return why.said === '' ? null : why.said
    case 'unchecked':
    case 'settings-unreadable':
      return reasonSaid(why.reason).raw
    default:
      return null
  }
}

const NOT_WRITTEN: Readonly<Record<NotWritten, string>> = {
  link: '它是一个链接',
  'in-the-way': '那个位置上有别的东西',
  'too-large': '它太大了',
  'read-only': '它是只读的',
  shared: '它还有别的名字（硬链接）',
  'file-system': '它所在的磁盘做不到先核内容再写',
  'not-allowed': '不许改它',
  changing: '它一直在变',
}
const UNDER_WAY: Readonly<Record<string, string>> = {
  merge: '合并',
  rebase: '变基',
  'cherry-pick': '挑拣提交',
  revert: '撤回提交',
}

function notWrittenWords(
  { files, count }: Pick<NotWrittenStop, 'files' | 'count'>,
  into: string,
): string {
  const [first] = files
  return first === undefined
    ? `有 ${String(count)} 个文件写不进${into}`
    : `${lastPart(first.path)} 写不进${into}：${NOT_WRITTEN[first.why]}${
        count > 1 ? `，还有 ${String(count - 1)} 个文件` : ''
      }`
}

const branch = (name: string | null): string =>
  name === null
    ? '一个不在分支上的提交'
    : /^[0-9a-f]{40,64}$/u.test(name)
      ? `提交 ${name.slice(0, 8)}`
      : ` ${name}`

/** `source`: what the workspace it lands in is called. */
export function stopWords(why: WorkspaceCopyStopBody, source: string): string {
  switch (why.kind) {
    case 'source-gone':
      return withReason(`${source} 不在了`, why.reason)
    case 'source-away':
      return withReason(`现在读不到 ${source}`, why.reason)
    case 'copy-gone':
      return '它的那一份目录不在了'
    case 'copy-away':
      return withReason('现在读不到它的那一份目录', why.reason)
    case 'unsupported':
      return reasonSaid(why.reason).words ?? '这里现在合不了'
    case 'round-failed':
      return '这一轮失败了'
    case 'round-cancelled':
      return '这一轮被取消了'
    case 'not-permitted':
      return `没有权限写 ${source}`
    case 'source-keeps-changing':
      return `一直有程序在写 ${source}`
    case 'out-of-time':
      return '等得太久'
    case 'other-branch':
      return `${source} 现在在${branch(why.now)}，这一份是从${branch(why.was)} 来的`
    case 'under-way': {
      const what = UNDER_WAY[why.what]
      return what === undefined ? `${source} 正忙着别的 Git 操作` : `${source} 正在${what}`
    }
    case 'cannot-write':
      return notWrittenWords(why, ` ${source}`)
    case 'copy-cannot-take':
      return notWrittenWords(why, '它的那一份')
    case 'no-room':
      return why.missingBytes === null
        ? '磁盘满了'
        : `磁盘满了，还差 ${formatBytes(why.missingBytes)}`
    case 'given-up':
      return `返工太多次：${reworkWords(why.rework)}`
  }
}

export function rawOfStop(why: WorkspaceCopyStopBody): string | null {
  if (why.kind === 'round-failed') return why.reason === '' ? null : why.reason
  if (why.kind === 'given-up') return rawOfRework(why.rework)
  return 'reason' in why ? reasonSaid(why.reason).raw : null
}

/** Where a line of work is, in a word of the shared table, and why when the word does not say enough. `raw`: as in a reason. */
export type Standing = Readonly<{ state: StateLabel; why: string | null; raw?: string | null }>

const landedStanding = (landed: Readonly<{ isOut: boolean }> | null): Standing =>
  landed === null
    ? { state: 'ended', why: '没有改动' }
    : { state: landed.isOut ? 'takenBack' : 'landed', why: null }

type Closed = Extract<WorkspaceCopyStageBody, { kind: 'closed' }>

function closedStanding({ as, landed }: Closed): Standing {
  switch (as.why) {
    case 'all-landed':
      return landedStanding(landed)
    case 'discarded':
      return {
        state: 'discarded',
        why:
          as.repositoriesNotKept === null
            ? null
            : `里面自建的仓库 ${filesWords(as.repositoriesNotKept)} 没有留下`,
      }
    case 'not-built': {
      const { words, raw } = reasonSaid(as.reason)
      return { state: 'notBuilt', why: words, raw }
    }
  }
}

const partly = (words: string, isPartly: boolean): string =>
  isPartly ? `${words}。已经合进去了一部分` : words

export function standingOf(stage: WorkspaceCopyStageBody, source: string): Standing {
  switch (stage.kind) {
    case 'building':
      return { state: 'inHand', why: '正在给它铺一份目录' }
    case 'working':
      return {
        state: 'inHand',
        why: stage.notYet === null ? null : `这一轮先不合：${stage.notYet}`,
      }
    case 'waiting':
      return {
        state: 'inLine',
        why: stage.ahead === 0 ? '下一个就是它' : `前面还有 ${String(stage.ahead)} 个`,
      }
    case 'taking-in':
      return { state: 'checking', why: `正在把 ${source} 的新改动带进来` }
    case 'checking':
      return { state: 'checking', why: `正在跑 ${stage.command}` }
    case 'writing':
      return { state: 'checking', why: `验过了，正在写进 ${source}` }
    case 'rework':
      return {
        state: 'rework',
        why: partly(reworkWords(stage.why), stage.isPartly),
        raw: rawOfRework(stage.why),
      }
    case 'stopped': {
      const state = stage.why.kind === 'round-cancelled' ? 'calledOff' : 'halted'
      return {
        state,
        why: partly(stopWords(stage.why, source), stage.isPartly),
        raw: rawOfStop(stage.why),
      }
    }
    case 'done':
      return landedStanding(stage.landed)
    case 'closed':
      return closedStanding(stage)
  }
}

type StageName = WorkspaceCopyStageBody['kind']
const STAGE_STATES: Readonly<Record<StageName, StateLabel>> = {
  building: 'inHand',
  working: 'inHand',
  waiting: 'inLine',
  'taking-in': 'checking',
  checking: 'checking',
  writing: 'checking',
  rework: 'rework',
  stopped: 'halted',
  done: 'ended',
  closed: 'closed',
}
/** Of another participant only this much is known. */
export const stageStanding = (stage: StageName): Standing => ({
  state: STAGE_STATES[stage],
  why: null,
})

type Took = Extract<WorkspaceCopyMarkBody, { kind: 'took' }>

/** What came into a copy from the source, and what clashes and was left for later. */
export function tookWords({ files, by, notTaken }: Took): string {
  const came =
    files.count === 0 ? [] : [`${whoseWords(by) ?? '别处'}改的 ${filesWords(files)} 带进来了`]
  const [first] = notTaken
  const left =
    first === undefined ? [] : [`${clashWords(first, false)}${further(notTaken.length)}，做完再理`]
  return [...came, ...left].join('；')
}

export function checkedWords(checked: WorkspaceLandingBody['checked']): string {
  if (checked === 'passed') return '验过'
  if (checked === 'no-check') return '没有验过，项目没写检查'
  if (checked === 'unchecked') return '没有验过'
  switch (checked.kind) {
    case 'passed':
      return '验过'
    case 'no-check':
      return '没有验过，项目没写检查'
    case 'unchecked':
      return withReason('没有验过', checked.reason)
  }
}
