import { Button } from '@omne-harness/ui-kit'
import { useId } from 'react'

const TAKEN_OUT = '删掉了'

export function Version({ name, text }: Readonly<{ name: string; text: string }>) {
  const id = useId()
  return (
    <div className="omne-version" role="group" aria-labelledby={id}>
      <span id={id}>{name}</span>
      {text === '' ? <em>{TAKEN_OUT}</em> : <pre>{text.replace(/\r?\n$/u, '')}</pre>}
    </div>
  )
}

/** The person's version of some lines and the one in the file, and what can be done about it. */
export function TwoVersions({
  mine,
  now,
  by,
  acts,
}: Readonly<{
  mine: string
  now: string
  by: string | null
  acts: readonly Readonly<{ label: string; run: () => void }>[]
}>) {
  return (
    <div className="omne-two-versions" role="group" aria-label="两份">
      <Version name="你的" text={mine} />
      <Version name={by === null ? '现在的' : `现在的，${by} 改的`} text={now} />
      <div className="omne-two-versions-acts">
        {acts.map(({ label, run }) => (
          <Button key={label} variant="outline" size="compact" onClick={run}>
            {label}
          </Button>
        ))}
      </div>
    </div>
  )
}
