import type { CallBrowser, DeviceClock, MicStream, Peer } from '../model/connection.ts'

/** The browser's own: the microphone as audio only, a real-time connection, and an audio element to hear the other end. */
export const browserCall: CallBrowser = {
  microphone: () => navigator.mediaDevices.getUserMedia({ audio: true }) as Promise<MicStream>,
  peer: () => new RTCPeerConnection() as unknown as Peer,
  hear(event) {
    const audio = new Audio()
    audio.autoplay = true
    const [stream] = event.streams
    audio.srcObject = (stream ?? new MediaStream([event.track as MediaStreamTrack])) as MediaStream
    void audio.play().catch(() => undefined)
    return () => {
      audio.pause()
      audio.srcObject = null
    }
  },
}

export const systemClock: DeviceClock = {
  now: () =>
    /* wall-clock: operation-timing -- the length of a call shown to the person */ performance.now(),
  after(ms, run) {
    const handle = setTimeout(run, ms)
    return () => clearTimeout(handle)
  },
}
