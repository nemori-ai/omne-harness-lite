import { definePart } from '@omne-harness/shell-contract'

export const workspacePage = definePart({
  name: 'workspace.page',
  label: '工作区页',
  summary: '登记与管理工作区',
  within: 'shell.workspace.page',
  depths: ['tokens', 'style'],
})

export const workspaceItem = definePart({
  name: 'workspace.item',
  label: '一个工作区',
  summary: '列表里的一行',
  within: 'workspace.list',
  depths: ['tokens', 'style'],
  when: '有工作区时',
})

export const workspaceInstance = definePart({
  name: 'workspace.instance',
  label: '一个实例',
  summary: '工作区的一个实例与它能不能用',
  within: 'workspace.detail',
  depths: ['tokens', 'style'],
  when: '点开一个工作区之后',
})

export const workspaceRegister = definePart({
  name: 'workspace.register',
  label: '登记工作区',
  summary: '填一个目录，登记成工作区',
  within: 'workspace.page',
  depths: ['tokens', 'style'],
  when: '还没有工作区，或按「登记目录」之后',
})

export const workspaceList = definePart({
  name: 'workspace.list',
  label: '工作区列表',
  summary: '这个租户的工作区',
  within: 'workspace.page',
  depths: ['tokens', 'style'],
})

export const workspaceDetail = definePart({
  name: 'workspace.detail',
  label: '工作区的详情',
  summary: '一个工作区的实例与授权',
  within: 'workspace.page',
  depths: ['tokens', 'style'],
  when: '点开一个工作区之后',
})

export const workspaceFiles = definePart({
  name: 'workspace.files',
  label: '文件',
  summary: '这段会话挂着的工作区里的文件：树与搜索',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开一段会话时',
})

export const workspaceFile = definePart({
  name: 'workspace.file',
  label: '树上的一行',
  summary: '一个工作区、一个目录或一个文件',
  within: 'workspace.files',
  depths: ['tokens', 'style'],
  when: '会话挂着工作区时',
})

export const workspaceElsewhere = definePart({
  name: 'workspace.elsewhere',
  label: '另存到',
  summary: '选一个工作区与路径，把没处存的改动放进去',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '打开的文件不在了或存不回去，按「另存到…」之后',
})

export const workspaceChanges = definePart({
  name: 'workspace.changes',
  label: '改动',
  summary: '分出去的几路各到哪了，和合进来的',
  within: 'workspace.files',
  depths: ['tokens', 'style'],
  when: '有几路在改这个工作区，并切到「改动」时',
})

export const workspaceLanding = definePart({
  name: 'workspace.landing',
  label: '合进来的一条',
  summary: '谁改的哪几个文件，验过没有，和退回',
  within: 'workspace.changes',
  depths: ['tokens', 'style'],
  when: '有一路合进来之后',
})

export const workspaceLandingChanges = definePart({
  name: 'workspace.landing-changes',
  label: '一次合入的改动',
  summary: '这一次带来的加与减，一个文件一段',
  within: 'session.side',
  depths: ['tokens', 'style'],
  when: '点开「合进来的」里的一条之后',
})

export const workspaceCrew = definePart({
  name: 'workspace.crew',
  label: '分出去的几路',
  summary: '一条回复里派出去的几路，一路一行，各到哪了',
  within: 'session.transcript',
  depths: ['tokens', 'style'],
  when: '一条回复里派出几份各改各的工作时',
})

export const workspaceCopies = definePart({
  name: 'workspace.copies',
  label: '副本',
  summary: '这个工作区分出去的每一份，在做什么，和接着做、丢弃、找回',
  within: 'workspace.detail',
  depths: ['tokens', 'style'],
  when: '这个工作区有副本，或这里做不了副本时',
})

export const workspaceParts = [
  workspacePage,
  workspaceItem,
  workspaceInstance,
  workspaceRegister,
  workspaceList,
  workspaceDetail,
  workspaceFiles,
  workspaceFile,
  workspaceElsewhere,
  workspaceChanges,
  workspaceLanding,
  workspaceLandingChanges,
  workspaceCrew,
  workspaceCopies,
] as const
