import type { WorkspaceInstanceBody, WorkspaceSummaryBody } from '@omne-harness/workspace-protocol'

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

export const reasonWords = (reason: string): string => REASONS[reason] ?? '现在读不了'

const STANDINGS: Readonly<Record<WorkspaceSummaryBody['standing'], string>> = {
  participant: '参与者',
  admin: '管理员',
  owner: '拥有者',
}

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

export const STALE = '连接断了，看到的可能是旧的。连上后会自己更新。'

/** Why what is shown may be old when nothing more will be heard by itself. */
export const staleSince = (outcome: string): string => `${readRefusal(outcome)}，看到的可能是旧的。`
