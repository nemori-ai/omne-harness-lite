import { Button } from '@omne-harness/ui-kit'
import { useState } from 'react'

export function ArchivedLine({ restore }: { readonly restore: () => Promise<string | null> }) {
  const [said, setSaid] = useState<string | null>(null)
  return (
    <p className="omne-session-archived" role="status">
      这段会话已归档。
      {said === null ? null : <span>{said}</span>}
      <Button
        type="button"
        variant="link"
        size="compact"
        onClick={() => void restore().then(setSaid)}
      >
        恢复
      </Button>
    </p>
  )
}
