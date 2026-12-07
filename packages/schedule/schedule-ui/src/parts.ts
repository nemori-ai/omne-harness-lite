import { definePart } from '@omne-harness/shell-contract'

export const scheduleRefresh = definePart({
  name: 'schedule.refresh',
  label: '刷新日程',
  summary: '重读列表与打开的日程',
  within: 'schedule.page',
  depths: ['tokens', 'style'],
})

export const scheduleFilter = definePart({
  name: 'schedule.filter',
  label: '日程的筛选',
  summary: '只看当前的，或看全部',
  within: 'schedule.list',
  depths: ['tokens', 'style'],
})

export const scheduleTitle = definePart({
  name: 'schedule.title',
  label: '日程的名字',
  summary: '打开的这条日程叫什么',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开一条日程且读到时',
})

export const scheduleUpcoming = definePart({
  name: 'schedule.upcoming',
  label: '接下来几次',
  summary: '这条日程之后几次的时间',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开一条日程且读到预览时',
})

export const scheduleActivation = definePart({
  name: 'schedule.activation',
  label: '要启用的日程',
  summary: '放行卡里写明将启用什么',
  within: 'human-intervention.paper.card.detail',
  depths: ['tokens', 'style'],
  when: '放行卡是启用日程的调用时',
})

export const schedulePage = definePart({
  name: 'schedule.page',
  label: '日程页',
  summary: '定好的时间与它们的下一次',
  within: 'shell.workspace.page',
  depths: ['tokens', 'style'],
})

export const scheduleList = definePart({
  name: 'schedule.list',
  label: '日程列表',
  summary: '左边的一列日程',
  within: 'schedule.page',
  depths: ['tokens', 'style'],
})

export const scheduleListRow = definePart({
  name: 'schedule.list.row',
  label: '日程的一行',
  summary: '列表里的一条日程',
  within: 'schedule.list',
  depths: ['tokens', 'style'],
  when: '有日程时',
})

export const scheduleReading = definePart({
  name: 'schedule.reading',
  label: '日程的阅读面',
  summary: '右边看一条日程的地方',
  within: 'schedule.page',
  depths: ['tokens', 'style'],
})
export const scheduleRun = definePart({
  name: 'schedule.run',
  label: '执行的一行',
  summary: '一份安排已发生的一次，或漏过的一段',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开一条日程且读到已发生的时',
})

export const scheduleHappened = definePart({
  name: 'schedule.happened',
  label: '已发生',
  summary: '一份安排已发生的几次，新的在前',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开一条日程且读到已发生的时',
})

export const scheduleJob = definePart({
  name: 'schedule.job',
  label: '作业详情',
  summary: '一份作业的状态、成因、要求与经过',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开一份作业且读到时',
})

export const scheduleJobCancel = definePart({
  name: 'schedule.job.cancel',
  label: '取消这一次',
  summary: '还没收场的作业可以取消',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开的作业还没收场时',
})

export const scheduleFeaturesEntry = definePart({
  name: 'schedule.features.entry',
  label: '系统功能的入口',
  summary: '列表里打开系统功能的一行',
  within: 'schedule.list',
  depths: ['tokens', 'style'],
  when: '有系统功能，或系统功能读不出时',
})

export const scheduleFeatures = definePart({
  name: 'schedule.features',
  label: '系统功能',
  summary: '系统带来的功能，可控的能自己订',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开系统功能且读到时',
})

export const scheduleFeature = definePart({
  name: 'schedule.feature',
  label: '一项系统功能',
  summary: '一项功能的说明、参数、错峰与订阅',
  within: 'schedule.features',
  depths: ['tokens', 'style'],
  when: '打开系统功能且读到时',
})

export const scheduleFeatureForm = definePart({
  name: 'schedule.feature.form',
  label: '订阅的参数',
  summary: '订阅或改参数时填的表',
  within: 'schedule.feature',
  depths: ['tokens', 'style'],
  when: '点开订阅或改参数时',
})

export const scheduleFeatureCancel = definePart({
  name: 'schedule.feature.cancel',
  label: '取消订阅',
  summary: '停掉订阅来的那份日程',
  within: 'schedule.feature',
  depths: ['tokens', 'style'],
  when: '这一项已订时',
})

export const scheduleNew = definePart({
  name: 'schedule.new',
  label: '新建日程',
  summary: '页头上打开新建的表单',
  within: 'schedule.page',
  depths: ['tokens', 'style'],
})

export const scheduleForm = definePart({
  name: 'schedule.form',
  label: '日程的表单',
  summary: '新建或修改一份日程时填的表',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '新建或修改日程时',
})

export const schedulePreview = definePart({
  name: 'schedule.form.preview',
  label: '表单的接下来三次',
  summary: '提交之前，照填的样子算出的接下来三次',
  within: 'schedule.form',
  depths: ['tokens', 'style'],
  when: '表单填到能算时',
})

export const scheduleEdit = definePart({
  name: 'schedule.edit',
  label: '修改日程',
  summary: '打开填好现在样子的表单',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开的日程能用表单改时',
})

export const schedulePause = definePart({
  name: 'schedule.pause',
  label: '暂停或恢复',
  summary: '生效的日程可以暂停，暂停的可以恢复',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开的日程生效或暂停时',
})

export const scheduleArchive = definePart({
  name: 'schedule.archive',
  label: '归档的确认',
  summary: 'agent 建的日程把成果存到哪，等你确认还是已经确认',
  within: 'schedule.reading',
  depths: ['tokens', 'style'],
  when: '打开的日程由 agent 建并且要归档时',
})

export const scheduleParts = [
  scheduleRefresh,
  scheduleFilter,
  scheduleTitle,
  scheduleUpcoming,
  scheduleActivation,
  schedulePage,
  scheduleList,
  scheduleListRow,
  scheduleReading,
  scheduleRun,
  scheduleHappened,
  scheduleJob,
  scheduleJobCancel,
  scheduleFeaturesEntry,
  scheduleFeatures,
  scheduleFeature,
  scheduleFeatureForm,
  scheduleFeatureCancel,
  scheduleNew,
  scheduleForm,
  schedulePreview,
  scheduleEdit,
  schedulePause,
  scheduleArchive,
] as const
