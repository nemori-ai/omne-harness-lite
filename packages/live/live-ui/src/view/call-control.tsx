import {
  Button,
  CallIcon,
  IconButton,
  InlineNotice,
  MicrophoneIcon,
  Switch,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { CallDevice } from '../model/connection.ts'
import { lengthText, noticeText } from '../model/words.ts'
import { liveCall, liveCallBusy, liveCallMic, liveCallPress, liveCallTime } from '../parts.ts'

export type RunControl = Readonly<{ running(): boolean; stop(): void }>

export type CallControlProps = Readonly<{
  device: CallDevice
  graceMs: number
  now: () => number
  run: RunControl
}>

/** Re-reads once a second while there is a line: the length of the call, and whether a round still runs. */
function useTick(active: boolean): void {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const handle = setInterval(() => setTick(tick => tick + 1), 1000)
    return () => clearInterval(handle)
  }, [active])
}

/** The call of one session: one button when idle, the microphone, the length and hanging up while in a call. */
export function CallControl({ device, graceMs, now, run }: CallControlProps): React.JSX.Element {
  const { state, notice, muted } = useSyncExternalStore(device.subscribe, device.read)
  useTick(state.phase !== 'idle')
  if (state.phase === 'idle') {
    const said = notice === null ? null : noticeText(notice, graceMs)
    return (
      <div className="omne-live-call" {...liveCall.props}>
        <div className="omne-live-call-row">
          <IconButton label="通话" onClick={() => device.press()} {...liveCallPress.props}>
            <CallIcon />
          </IconButton>
        </div>
        {said === null ? null : <InlineNotice tone={said.tone}>{said.text}</InlineNotice>}
      </div>
    )
  }
  const hangUp = (
    <IconButton label="挂断" onClick={() => device.hangUp()} {...liveCallPress.props}>
      <CallIcon className="rotate-180" />
    </IconButton>
  )
  if (state.phase !== 'in-call') {
    const waiting = run.running()
    return (
      <div className="omne-live-call" {...liveCall.props}>
        <div className="omne-live-call-row">{hangUp}</div>
        {waiting ? (
          <div className="omne-live-call-row" {...liveCallBusy.props}>
            <span>这一轮结束后接通</span>
            <Button variant="outline" onClick={() => run.stop()}>
              停下这一轮并通话
            </Button>
          </div>
        ) : null}
      </div>
    )
  }
  return (
    <div className="omne-live-call" {...liveCall.props}>
      <div className="omne-live-call-row">
        <span
          className="omne-live-call-mic"
          role="img"
          aria-label="麦克风开着"
          {...liveCallMic.props}
        >
          <MicrophoneIcon />
        </span>
        <span
          className="omne-live-call-time"
          role="timer"
          aria-label="通话时长"
          {...liveCallTime.props}
        >
          {lengthText(now() - state.since)}
        </span>
        <Switch
          aria-label="静音"
          checked={muted}
          onCheckedChange={checked => device.mute(checked)}
        />
        {hangUp}
      </div>
    </div>
  )
}
