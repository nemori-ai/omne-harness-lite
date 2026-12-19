import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'

const generations = new WeakMap<Context, string>()

export function writerGenerationOf(ctx: Context): string {
  const known = generations.get(ctx.root)
  if (known !== undefined) return known
  const made = randomUUID()
  generations.set(ctx.root, made)
  return made
}
