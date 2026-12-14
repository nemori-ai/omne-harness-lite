import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const MASTER_KEY_BYTES = 32
const NONCE_BYTES = 12
const TAG_BYTES = 16
const CIPHER = 'aes-256-gcm'

/** Seals one secret under a master key. The context is not kept in the sealed text: only the same context opens it. */
export function sealSecret(masterKey: Uint8Array, context: string, secret: string): string {
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv(CIPHER, masterKey, nonce, { authTagLength: TAG_BYTES })
  cipher.setAAD(Buffer.from(context))
  // JSON keeps every code unit of the secret, also one that is not well-formed text.
  const body = Buffer.concat([cipher.update(JSON.stringify(secret), 'utf8'), cipher.final()])
  return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url')
}

/** Opens a sealed secret. Another key, another context or a changed byte opens nothing. */
export function openSecret(
  masterKey: Uint8Array,
  context: string,
  sealed: string,
): string | undefined {
  const bytes = Buffer.from(sealed, 'base64url')
  if (bytes.length < NONCE_BYTES + TAG_BYTES) return undefined
  const body = bytes.subarray(NONCE_BYTES, bytes.length - TAG_BYTES)
  const decipher = createDecipheriv(CIPHER, masterKey, bytes.subarray(0, NONCE_BYTES), {
    authTagLength: TAG_BYTES,
  })
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES))
  try {
    const secret: unknown = JSON.parse(
      Buffer.concat([decipher.update(body), decipher.final()]).toString(),
    )
    return typeof secret === 'string' ? secret : undefined
  } catch {
    return undefined
  }
}
