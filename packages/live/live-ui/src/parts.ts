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

export const liveCall = at(
  'live.call',
  '通话',
  '这个会话的通话：按下接通，通话中显示麦克风与时长，挂断',
  'session.transcript',
  '打开一段会话时',
)
export const liveCallPress = at(
  'live.call.press',
  '通话或挂断',
  '按下通话，接通前与通话中是挂断',
  'live.call',
)
export const liveCallMic = at(
  'live.call.mic',
  '麦克风开着',
  '通话中麦克风一直开着的记号',
  'live.call',
  '通话中',
)
export const liveCallTime = at(
  'live.call.time',
  '通话时长',
  '这通通话已经多久',
  'live.call',
  '通话中',
)
export const liveCallBusy = at(
  'live.call.busy',
  '等这一轮结束',
  '别的一轮在跑时：这一轮结束后接通，或停下这一轮并通话',
  'live.call',
  '按通话时别的一轮在跑',
)

export const liveCallWaiting = at(
  'live.call.waiting',
  '有事在等你决定',
  '这个会话有卡在等人回答时的一个点',
  'live.call',
  '通话中有卡在等人',
)

export const liveParts = [
  liveCall,
  liveCallPress,
  liveCallMic,
  liveCallTime,
  liveCallBusy,
  liveCallWaiting,
] as const
