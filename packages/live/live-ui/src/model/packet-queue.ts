/** One 20 ms packet at 48 kHz, in samples of the clock the connection stamps its frames with. */
export const PACKET_SAMPLES = 960
export const KEPT_PACKETS = 30 * 50

export type Timed = Readonly<{ data: ArrayBuffer; at: number }>

/** The packets of a voice on their way out: held until released, then first, and every later frame behind them. */
export class PacketQueue {
  #packets: ArrayBuffer[] = []
  #phase: 'held' | 'due' | 'through' = 'held'
  #shift = 0

  /** Past the most it holds the oldest goes, so a line that never comes up holds no more than this. */
  keep(packet: ArrayBuffer): void {
    if (this.#phase === 'through') return
    this.#packets.push(packet)
    if (this.#packets.length > KEPT_PACKETS) this.#packets.shift()
  }

  release(): void {
    if (this.#phase === 'held') this.#phase = 'due'
  }

  through(): boolean {
    return this.#phase === 'through'
  }

  /** What goes out when the connection makes one frame; the stamps never go back. */
  next(frame: Timed): readonly Timed[] {
    if (this.#phase === 'held') return []
    if (this.#phase === 'through') return [{ ...frame, at: stamp(frame.at + this.#shift) }]
    this.#phase = 'through'
    const packets = this.#packets.splice(0)
    if (packets.length === 0) return [frame]
    // This frame is sound the last kept packet already carries: they go in its place.
    this.#shift = (packets.length - 1) * PACKET_SAMPLES
    return packets.map((data, index) => ({ data, at: stamp(frame.at + index * PACKET_SAMPLES) }))
  }
}

/** The clock of the frames is 32 bits wide and wraps. */
const stamp = (at: number): number => at >>> 0
