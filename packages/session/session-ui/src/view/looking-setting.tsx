import { InlineNotice, Switch } from '@omne-harness/ui-kit'
import { useId, useSyncExternalStore } from 'react'
import type { LookingChoice } from '../model/looking-choice.ts'

/** Whether what is on show goes along with what the person says: theirs alone, wherever they sign in. */
export function LookingSetting({ choice }: Readonly<{ choice: LookingChoice }>) {
  const { wanted, isSaving, failure } = useSyncExternalStore(choice.subscribe, choice.read)
  const [title, purpose] = [useId(), useId()]
  return (
    <>
      <div className="omne-looking-setting">
        <div>
          <strong id={title}>说话时带上正看着的文件</strong>
          <p id={purpose}>
            「预览」里正开着哪个文件，发出的话就告诉 Agent 是哪一个，不带内容。关掉之后不再带。
          </p>
        </div>
        <Switch
          aria-labelledby={title}
          aria-describedby={purpose}
          checked={wanted === true}
          disabled={wanted === null}
          aria-busy={isSaving}
          onCheckedChange={next => void choice.set(next)}
        />
      </div>
      {failure === null ? null : (
        <InlineNotice tone="caution" role="status">
          <p>{failure}</p>
        </InlineNotice>
      )}
    </>
  )
}
