// Each answered a real batch sent through the product's own transport on 2026-12-22, at half its price. Luna 6 and its pro
// are left out: their batches were still queued after an hour and a half. The Pro models of 6.1 and 6.2 are left out: no batch of theirs was sent.
export const OPENAI_BATCHES: ReadonlySet<string> = new Set([
  'openai/gpt-6.3-astra',
  'gpt-6.3-astra',
  'openai/gpt-6.2-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-6.1-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-5.6-terra',
  'openai/gpt-5.6-luna',
  'openai/gpt-6-astra-pro',
  'openai/gpt-6-sol-pro',
  'openai/gpt-5.6-terra-pro',
  'openai/gpt-5.6-luna-pro',
])
