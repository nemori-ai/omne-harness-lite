import type { Picture } from './tab-sight.ts'

export type Drawn = Readonly<{ width: number; height: number }>
export type Draw = (image: CanvasImageSource, size: Drawn) => void

/** The pictures of one tab, decoded in the order they came. A picture without a codec needs the one before it, so after
 *  one that would not decode nothing is drawn until `again` brings a picture that stands on its own. */
export class Pictures {
  #decoder: VideoDecoder | undefined
  #shape = ''
  #lost = true
  readonly #draw: Draw
  readonly #again: () => void

  constructor(draw: Draw, again: () => void) {
    this.#draw = draw
    this.#again = again
  }

  take({ number, codec, width, height, bytes }: Picture): void {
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
          this.#draw(frame, { width: frame.displayWidth, height: frame.displayHeight })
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
