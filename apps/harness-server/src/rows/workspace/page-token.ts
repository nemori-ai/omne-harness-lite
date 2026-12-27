import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const NONCE = 12
const TAG = 16

/** Where a page ended may be a name that its reader may not be told: they get it sealed, to give back as it is. It opens in this process alone. */
export function pageTokens() {
  const key = randomBytes(32)
  return {
    seal(place: unknown): string {
      const nonce = randomBytes(NONCE)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      const sealed = Buffer.concat([cipher.update(JSON.stringify(place), 'utf8'), cipher.final()])
      return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64url')
    },
    /** Undefined: it was not sealed here. */
    open(token: string): unknown {
      const bytes = Buffer.from(token, 'base64url')
      if (bytes.length <= NONCE + TAG) return undefined
      try {
        const opened = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, NONCE))
        opened.setAuthTag(bytes.subarray(NONCE, NONCE + TAG))
        const text = [opened.update(bytes.subarray(NONCE + TAG)), opened.final()]
        return JSON.parse(Buffer.concat(text).toString('utf8'))
      } catch {
        return undefined
      }
    },
  }
}
export type PageTokens = ReturnType<typeof pageTokens>
