import { PacketQueue } from '../model/packet-queue.ts'

type EncodedFrame = {
  data: ArrayBuffer
  getMetadata(): Readonly<Record<string, unknown> & { rtpTimestamp?: number }>
}
type EncodedFrameMaker = new (
  frame: EncodedFrame,
  init: Readonly<{ metadata: Readonly<Record<string, unknown>> }>,
) => EncodedFrame
type Frames = Readonly<{
  readable: ReadableStream<EncodedFrame>
  writable: WritableStream<EncodedFrame>
}>
export type ToLine =
  | (Readonly<{ kind: 'sender' }> & Frames)
  | Readonly<{ kind: 'packet'; data: ArrayBuffer }>
  | Readonly<{ kind: 'release' }>
export type FromLine = Readonly<{ kind: 'through' }> | Readonly<{ kind: 'broke' }>

const { RTCEncodedAudioFrame: Frame } = globalThis as unknown as {
  RTCEncodedAudioFrame: EncodedFrameMaker
}
const queue = new PacketQueue()
const say = (said: FromLine): void => postMessage(said)

async function pass({ readable, writable }: Frames): Promise<void> {
  const reader = readable.getReader()
  const writer = writable.getWriter()
  for (;;) {
    const { value: frame, done } = await reader.read()
    if (done) return
    const metadata = frame.getMetadata()
    const before = queue.through()
    const out = queue.next({ data: frame.data, at: metadata.rtpTimestamp ?? 0 })
    if (queue.through() && !before) say({ kind: 'through' })
    for (const { data, at } of out) {
      const made = new Frame(frame, { metadata: { ...metadata, rtpTimestamp: at } })
      made.data = data
      await writer.write(made)
    }
  }
}

globalThis.onmessage = ({ data }: MessageEvent<ToLine>) => {
  if (data.kind === 'sender') pass(data).catch(() => say({ kind: 'broke' }))
  else if (data.kind === 'packet') queue.keep(data.data)
  else queue.release()
}
