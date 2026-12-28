import { formatInstant } from '@omne-harness/ui-kit'
import type {
  WorkspaceFileLookBody,
  WorkspaceInstanceBody,
  WorkspaceSummaryBody,
} from '@omne-harness/workspace-protocol'

export const REASONS: Readonly<Partial<Record<string, string>>> = {
  'not-a-participant': '对方还不是这个工作区的参与者',
  'owner-needs-none': '拥有者不需要授予',
  'not-an-admin': '对方不是管理员',
  'type-unknown': '不认识这种工作区的类型',
  occupied: '这个目录已经属于另一个工作区',
  gone: '这个工作区已经不在了',
  busy: '这个工作区正忙，稍后再试',
  'invalid-request': '请求的写法不对',
  'not-a-directory': '这不是一个目录',
  'not-the-real-path': '这个路径经过了链接，写它的真实路径',
  'not-found': '这个目录不存在',
  'bad-path': '这个路径不对',
  'not-a-file': '这不是一个普通文件',
  'is-link': '这是一个链接，这里不跟进去',
  'through-link': '路上经过一个链接，这里不跟进去',
  shared: '它还有别的名字（硬链接），那个名字可能在工作区外面，这里不读',
  'other-volume': '它在另一个磁盘上，这里不读',
  'no-access': '服务没有读它的权限',
  'too-large': '它太大了，读不过来',
  'not-a-pattern': '这样写不能找',
  'pattern-too-large': '这条表达式太大，找不过来',
}

const WRITE_REASONS: Readonly<Partial<Record<string, string>>> = {
  shared: '它还有别的名字（硬链接），存了会断开那个名字',
  'other-volume': '它在另一个磁盘上，这里不写',
  'no-access': '服务没有写它的权限',
  'too-large': '写出来超过 4 MB，这里存不了',
  'cannot-check-content': '服务所在的地方做不到先核内容再写',
}

export const writeRefusal = (reason: string): string =>
  WRITE_REASONS[reason] ?? REASONS[reason] ?? '服务没有收下'

const TREE_REASONS: Readonly<Partial<Record<string, string>>> = {
  shared: '它还有别的名字（硬链接），这里不动它',
  'bad-path': '这个名字用不了',
  'not-a-directory': '上面那一级不是目录',
  'other-volume': '那里在另一个磁盘上，移不过去',
  'cannot-check-content': '服务所在的地方做不到先核内容再改',
}

export const treeRefusal = (reason: string): string => TREE_REASONS[reason] ?? writeRefusal(reason)

export const unusable = (reason: string): string => {
  const known = REASONS[reason]
  return known === undefined ? '这个工作区现在用不了' : `这个工作区现在用不了：${known}`
}

type Saving = NonNullable<Extract<WorkspaceFileLookBody, { kind: 'file' }>['saving']>

const NOT_SAVED: Readonly<Record<Extract<Saving, { kind: 'absent' }>['why'], string>> = {
  platform: '服务所在的系统上还不能先核内容再写',
  'file-system': '它所在的磁盘做不到先核内容再写',
  'nowhere-to-keep': '服务没有地方留住被盖掉的内容',
  'no-access': '服务没有写它的权限',
  'too-large': '它超过 4 MB',
  shared: '它还有别的名字（硬链接），存了会断开那个名字',
}
export const NO_WRITING = '没有写这个工作区的权限'

/** Why a file cannot be saved, as its service says; null when it can. One that says nothing is of an older version. */
export const notSaved = (saving: Saving | undefined): string | null =>
  saving === undefined
    ? '服务的版本还不能存'
    : saving.kind === 'offered'
      ? null
      : NOT_SAVED[saving.why]

export const reasonWords = (reason: string): string => REASONS[reason] ?? '现在读不了'

const STANDINGS: Readonly<Record<WorkspaceSummaryBody['standing'], string>> = {
  participant: '参与者',
  admin: '管理员',
  owner: '拥有者',
}

export const isNoCopy = ({ copyOf }: WorkspaceInstanceBody): boolean => copyOf === undefined

/** A workspace as a person names it: the last part of its directory. */
export const directoryName = (address: string): string =>
  address
    .split(/[\\/]/u)
    .filter(part => part !== '')
    .at(-1) ?? address

export const standingText = (standing: WorkspaceSummaryBody['standing']): string =>
  STANDINGS[standing]

/** An availability that is not the normal one, as a person reads it; an available one says nothing. */
export function availabilityText(
  availability: Exclude<WorkspaceInstanceBody['availability'], { kind: 'available' }>,
): string {
  switch (availability.kind) {
    case 'unavailable': {
      const known = REASONS[availability.reason]
      return known === undefined ? '用不了' : `用不了：${known}`
    }
    case 'unknown':
      return '现在不知道能不能用'
  }
}

const REFUSED_READS: Readonly<Record<string, string>> = {
  denied: '没有权限看工作区',
  'basis-unavailable': '工作区暂时读不到',
  'protocol-rejected': '这一页与服务的版本对不上，更新之后再试',
  'not-found': '没有这个工作区',
  unavailable: '连不上服务',
  uncertain: '没有收到答复',
}

/** Why a read of the workspaces did not succeed, as a person reads it; never the outcome's own code. */
export const readRefusal = (outcome: string): string => REFUSED_READS[outcome] ?? '原因不明'

export const notOpenedWords = (path: string, reason: string): string =>
  `打不开 ${path}：${reason}。`

/** Why there is no room to change a file: nothing is written over that could not be kept if it had to be. */
export const noRoomWords = (
  room: Readonly<
    | { what: 'disk' }
    | { what: 'overwritten'; freesAtMs: number }
    | { what: 'too-large-to-keep'; mostBytes: number }
  >,
): string => {
  switch (room.what) {
    case 'disk':
      return '磁盘满了'
    case 'overwritten':
      return `服务用来留住被盖掉内容的地方满了，留不住就不写。最早 ${formatInstant(new Date(room.freesAtMs).toISOString())} 空出一些`
    case 'too-large-to-keep':
      return `文件太大，被盖掉时留不住：能改的最大 ${Math.max(1, Math.floor(room.mostBytes / 1024 / 1024))} MB`
  }
}

export const AUTHORS = {
  person: '你',
  agent: 'agent',
  'another-participant': '另一位参与者',
} as const

export const NO_RECORD = '有一段改动没有记录，可能还有别的文件变过。'

export const STALE = '连接断了，看到的可能是旧的。连上后会自己更新。'

/** Why what is shown may be old when nothing more will be heard by itself. */
export const staleSince = (outcome: string): string => `${readRefusal(outcome)}，看到的可能是旧的。`
