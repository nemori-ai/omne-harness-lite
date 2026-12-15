import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { misfit, type Misfit, type Shape } from '@omne-harness/shape'

type Shaped = Readonly<{ shape?: Shape }>

/** A body is kept as a tagged tree; a shape says what the author wrote, so the check reads one as the other. */
const plainOf = (body: unknown): unknown => {
  try {
    return JSON.parse(writeJsonText(body as JsonValue))
  } catch {
    return body
  }
}

/** Where a body does not fit what its category declared, before the category judges what a shape cannot say. */
export function bodyMisfit(contract: Shaped, body: unknown): Misfit | null {
  const { shape } = contract
  return shape === undefined ? null : misfit(shape, plainOf(body))
}
