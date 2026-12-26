export type LivePicture = Readonly<{
  number: number
  codec?: string | undefined
  width: number
  height: number
  bytes: Uint8Array
}>
export type Drawn = Readonly<{ width: number; height: number; number: number }>
export type Draw = (image: CanvasImageSource, size: Drawn) => void

export class LivePictures {
  #decoder: VideoDecoder | undefined
  #shape = ''
  #lost = true
  readonly #draw: Draw
  readonly #again: () => void

  constructor(draw: Draw, again: () => void) {
    this.#draw = draw
    this.#again = again
  }

  take({ number, codec, width, height, bytes }: LivePicture): void {
    if (codec !== undefined) this.#ready(codec, width, height)
    if (this.#lost || this.#decoder?.state !== 'configured') return
    const type = codec === undefined ? 'delta' : 'key'
    try {
      this.#decoder.decode(new EncodedVideoChunk({ type, timestamp: number, data: bytes }))
    } catch {
      this.#fail()
    }
  }

  close(): void {
    if (this.#decoder !== undefined && this.#decoder.state !== 'closed') this.#decoder.close()
    this.#decoder = undefined
    this.#shape = ''
    this.#lost = true
  }

  #ready(codec: string, codedWidth: number, codedHeight: number): void {
    const shape = `${codec} ${String(codedWidth)}x${String(codedHeight)}`
    this.#lost = false
    if (this.#shape === shape && this.#decoder?.state === 'configured') return
    this.close()
    const decoder = new VideoDecoder({
      output: frame => {
        if (decoder === this.#decoder)
          this.#draw(frame, {
            width: frame.displayWidth,
            height: frame.displayHeight,
            number: frame.timestamp,
          })
        frame.close()
      },
      error: () => {
        if (decoder === this.#decoder) this.#fail()
      },
    })
    this.#decoder = decoder
    this.#shape = shape
    this.#lost = false
    decoder.configure({
      codec,
      codedWidth,
      codedHeight,
      optimizeForLatency: true,
      hardwareAcceleration: 'prefer-hardware',
    })
  }

  #fail(): void {
    if (this.#lost) return
    this.close()
    this.#again()
  }
}

export const drawnOn =
  (canvas: Readonly<{ current: HTMLCanvasElement | null }>): Draw =>
  (image, { width, height }) => {
    const { current } = canvas
    if (current === null) return
    if (current.width !== width || current.height !== height)
      Object.assign(current, { width, height })
    current
      .getContext('2d', { alpha: false, desynchronized: true })
      ?.drawImage(image, 0, 0, width, height)
  }
