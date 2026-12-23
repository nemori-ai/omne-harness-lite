// Each answered a real batch sent through the product's own transport on 2026-12-22, at half its price. Opus 5.6 and
// Sonnet 5.6 have no batch version yet.
export const ANTHROPIC_BATCHES: ReadonlySet<string> = new Set([
  'anthropic/claude-fable-5.2',
  'anthropic/claude-fable-5.1',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
])
