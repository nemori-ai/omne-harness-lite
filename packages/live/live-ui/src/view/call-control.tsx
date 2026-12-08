import { Button, CallIcon, InlineNotice, MicrophoneIcon } from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { CallDevice } from '../model/connection.ts'
import { lengthText, noticeText } from '../model/words.ts'
import {
  liveCall,
  liveCallBusy,
  liveCallMic,
  liveCallPress,
  liveCallTime,
  liveCallWaiting,
} from '../parts.ts'

export type RunControl = Readonly<{ running(): boolean; stop(): void }>

export type CallControlProps = Readonly<{
  device: CallDevice
  graceMs: number
  now: () => number
  run: RunControl
  /** How many cards of this session wait for the person now, as the session page reads it. */
  waiting: number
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

/** The call of one session: a worded call button when idle; the microphone, the length, mute and hang up in a call;
 * a mark when the session has cards waiting for the person. */
export function CallControl({
  device,
  graceMs,
  now,
  run,
  waiting,
}: CallControlProps): React.JSX.Element {
  const { state, notice, muted, legTaken } = useSyncExternalStore(device.subscribe, device.read)
  useTick(state.phase !== 'idle')
  if (state.phase === 'idle') {
    const said = notice === null ? null : noticeText(notice, graceMs)
    return (
      <div className="omne-live-call" {...liveCall.props}>
        <div className="omne-live-call-row">
          <Button variant="outline" onClick={() => device.press()} {...liveCallPress.props}>
            <CallIcon aria-hidden="true" />
            通话
          </Button>
        </div>
        {said === null ? null : <InlineNotice tone={said.tone}>{said.text}</InlineNotice>}
      </div>
    )
  }
  const hangUp = (
    <Button variant="destructive" onClick={() => device.hangUp()} {...liveCallPress.props}>
      挂断
    </Button>
  )
  const asking =
    waiting > 0 ? (
      <span
        className="omne-live-call-waiting"
        role="img"
        aria-label="有事在等你决定"
        {...liveCallWaiting.props}
      />
    ) : null
  if (state.phase !== 'in-call') {
    const busy = !legTaken && run.running()
    return (
      <div className="omne-live-call" {...liveCall.props}>
        <div className="omne-live-call-row">
          {hangUp}
          {asking}
        </div>
        {busy ? (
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
        {asking}
        <Button variant="outline" aria-pressed={muted} onClick={() => device.mute(!muted)}>
          {muted ? '取消静音' : '静音'}
        </Button>
        {hangUp}
      </div>
    </div>
  )
}
