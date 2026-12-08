import { definePart } from '@omne-harness/shell-contract'

const at = (name: string, label: string, summary: string, within: string, when?: string) =>
  definePart({
    name,
    label,
    summary,
    within,
    depths: ['tokens', 'style'],
    ...(when ? { when } : {}),
  })

export const liveCallEntry = at(
  'live.call.entry',
  '通话',
  '输入框那一行里的通话入口；有输入来源时旁边选这一通开哪几项',
  'session.composer',
  '这个会话空闲、没有在通话时',
)
export const liveCallStatus = at(
  'live.call.status',
  '通话的状态',
  '接通中、这一轮结束后接通、在听、在说、已静音或通话中，带音量记号与时长',
  'session.call-bar',
  '通话从按下到挂断',
)
export const liveCallMic = at(
  'live.call.mic',
  '麦克风开着',
  '通话中麦克风开着的记号：量得到声音时是三个墨点，量不到时是麦克风；静音时不出现',
  'live.call.status',
  '通话中',
)
export const liveCallTime = at(
  'live.call.time',
  '通话时长',
  '这通通话已经多久',
  'live.call.status',
  '通话中',
)
export const liveCallBusy = at(
  'live.call.busy',
  '等这一轮结束',
  '别的一轮在跑时：停下这一轮并通话，或取消',
  'session.call-bar',
  '按通话时别的一轮在跑',
)
export const liveCallSources = at(
  'live.call.sources',
  '输入来源',
  '这通通话的输入来源，各一个开关',
  'session.call-bar',
  '通话中且有输入来源时',
)

export const liveParts = [
  liveCallEntry,
  liveCallStatus,
  liveCallMic,
  liveCallTime,
  liveCallBusy,
  liveCallSources,
] as const
