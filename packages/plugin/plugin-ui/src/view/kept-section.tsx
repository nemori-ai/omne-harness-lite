import { Ago, ImpactPanel, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useState, type JSX } from 'react'
import { sizeText, type KeptAmount, type KeptDataFace } from './kept-data.ts'

type Amount = KeptAmount | Readonly<{ kind: 'reading' }>

/** What a plugin keeps now, read again after each clear; without the data of the plugins it cannot be read. */
export function useKept(data: KeptDataFace | undefined, name: string) {
  const [amount, setAmount] = useState<Amount>({ kind: 'reading' })
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (data === undefined) {
      setAmount({ kind: 'unavailable' })
      return undefined
    }
    let live = true
    setAmount({ kind: 'reading' })
    void data.describe(name).then(read => {
      if (live) setAmount(read)
    })
    return () => {
      live = false
    }
  }, [data, name, turn])
  return { amount, reread: () => setTurn(next => next + 1) }
}

const amountText = (amount: Extract<Amount, { kind: 'read' }>) =>
  `${String(amount.entries)} 条，共 ${sizeText(amount.bytes)}`

export function KeptSection({ amount }: Readonly<{ amount: Amount }>): JSX.Element {
  return (
    <>
      <h3 className="plugin-view-section">它存的东西</h3>
      {amount.kind === 'reading' ? (
        <LoadingState label="正在读取它存的东西……" />
      ) : amount.kind === 'unavailable' ? (
        <p className="plugin-view-hint">这一次读不到它存了什么。</p>
      ) : amount.entries === 0 ? (
        <p className="plugin-view-hint">它没有存东西。</p>
      ) : (
        <p className="plugin-view-description">
          {amountText(amount)}
          {amount.updated !== null && (
            <>
              ，最近一次写在 <Ago at={new Date(amount.updated).toISOString()} />
            </>
          )}
          。
        </p>
      )}
      <p className="plugin-view-hint">
        禁用或移除这份 Plugin 都不删这些；再装上同名的一份还读得到。要删，在「更多」里删。
      </p>
    </>
  )
}

type ClearPanelProps = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  name: string
  amount: Amount
  data: KeptDataFace | undefined
  onCleared: () => void
}>

const REFUSED: Readonly<Record<string, string>> = {
  denied: '你现在不能替这个租户删它存的东西。',
  'basis-unavailable': '现在删不了：存储答不上来。什么都没删。',
}

/** Asks before everything the plugin keeps goes; a clear whose end is not known says so, and asking again is safe. */
export function ClearPanel(props: ClearPanelProps): JSX.Element {
  const { open, onOpenChange, title, name, amount, data, onCleared } = props
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const [asked, setAsked] = useState<Amount>(amount)
  useEffect(() => {
    if (!open) return
    setError(undefined)
    setAsked(amount)
  }, [open, amount])
  return (
    <ImpactPanel
      open={open}
      onOpenChange={onOpenChange}
      title={`删掉「${title}」存的东西`}
      affected={
        asked.kind === 'read' ? (
          <p>{amountText(asked)}，全部删掉，删了找不回来。</p>
        ) : (
          <p>它存的全部东西，删了找不回来。</p>
        )
      }
      kept="这份 Plugin 本身、它的设置与权限。之后它还能再存。"
      confirmLabel="删掉"
      cancelLabel="不删"
      tone="danger"
      pending={pending}
      confirmDisabled={data === undefined}
      error={error}
      onConfirm={() => {
        if (data === undefined) return
        setPending(true)
        void data.clear(name).then(cleared => {
          setPending(false)
          if (cleared.kind === 'done') {
            onOpenChange(false)
            onCleared()
          } else if (cleared.kind === 'unknown')
            setError('不知道删掉了没有。再删一次是安全的，删过的不会再删一遍。')
          else setError(REFUSED[cleared.outcome] ?? '没有删成。什么都没删。')
        })
      }}
    />
  )
}
