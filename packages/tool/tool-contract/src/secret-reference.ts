declare const secretReferenceBrand: unique symbol
/** A token that stands for a secret value in tool parameters and receipts. Whoever holds it cannot read the value. */
export type SecretReference = string & { readonly [secretReferenceBrand]: true }
/** The keeper that resolves the token, and the body only that keeper reads. */
export type SecretReferenceParts = Readonly<{ keeper: string; body: string }>

const PREFIX = 'secret-ref'
const KEEPER = /^[a-z][a-z0-9-]{0,31}$/
const BODY = /^[A-Za-z0-9_-]{1,16384}$/

export function secretReference({ keeper, body }: SecretReferenceParts): SecretReference {
  if (!KEEPER.test(keeper)) throw new TypeError('the keeper of a secret reference is not a name')
  if (!BODY.test(body)) throw new TypeError('the body of a secret reference is not base64url text')
  return `${PREFIX}:${keeper}:${body}` as SecretReference
}

export function startsAsSecretReference(text: string): boolean {
  return text.startsWith(`${PREFIX}:`)
}

/** Reads a token. Text of any other shape is not a secret reference. */
export function readSecretReference(text: string): SecretReferenceParts | undefined {
  const [prefix, keeper, body, ...rest] = text.split(':')
  if (prefix !== PREFIX || keeper === undefined || body === undefined || rest.length > 0)
    return undefined
  return KEEPER.test(keeper) && BODY.test(body) ? { keeper, body } : undefined
}
