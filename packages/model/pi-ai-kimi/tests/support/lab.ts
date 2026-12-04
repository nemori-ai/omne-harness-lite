import type { PiModelRecordHead } from '@omne-harness/pi-ai-transport'

/** The owner of the record these tests keep for the shared hooks; no product record is one of them. */
export const LAB_OWNER = 'pi-ai-kimi-lab'

/** A record of these tests: the hooks read nothing of a record but its head. */
export const LAB_RECORD = {
  name: 'lab/kimi-chat',
  revision: '1',
  route: { provider: 'openrouter', model: 'lab/kimi-chat' },
  status: 'current',
} as const satisfies PiModelRecordHead
