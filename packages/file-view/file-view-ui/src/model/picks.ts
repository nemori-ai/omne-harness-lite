import {
  pickFor,
  pickKeysOf,
  readPicks,
  writtenPicks,
  type NamedFile,
  type ViewName,
} from '@omne-harness/file-view-contract'

/** One text kept on this device. It may be gone, or changed by another window, whenever it is read. */
export type DeviceText = Readonly<{ read: () => string | null; write: (text: string) => void }>

const inMemory = (): DeviceText => {
  let held: string | null = null
  return { read: () => held, write: text => void (held = text) }
}

/** What each kind of file is opened in when the person picked something else than it would open in. */
export class Picks {
  readonly #device: DeviceText

  constructor(device: DeviceText = inMemory()) {
    this.#device = device
  }

  of(file: NamedFile): ViewName | null {
    return pickFor(readPicks(this.#device.read()), pickKeysOf(file, new Set()).sought)
  }

  keep(file: NamedFile, offered: ReadonlySet<string>, view: ViewName): void {
    const { sought, kept } = pickKeysOf(file, offered)
    const before = readPicks(this.#device.read())
    // A longer ending would be read before this one, and is what was picked earlier for the same file.
    const longer = sought.slice(0, sought.indexOf(kept))
    const rest = Object.entries(before).filter(([key]) => !longer.includes(key))
    const { by, id } = view
    this.#device.write(writtenPicks({ ...Object.fromEntries(rest), [kept]: { by, id } }))
  }
}
