import type { CreationDetail } from '@omne-harness/assets-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import {
  Button,
  Field,
  fieldHintId,
  Input,
  LoadingState,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Textarea,
  NoticeLine,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type JSX } from 'react'
import type { LocalFile } from '../model/assets-driver.ts'
import { bodyOfFields, bodyOfText, type Entered } from '../model/create-body.ts'
import type { Creating } from '../model/creation.ts'
import type { CategoryGovernance } from '../model/governance.ts'
import { formOf, type FormField } from '../model/value-control.ts'
import { nameFileOf, writtenName } from '../model/written-name.ts'
import { assetsCreate, assetsCreateSubmit } from '../parts.ts'

type Creatable = Exclude<CreationDetail, { kind: 'none' }>
type Directory = Extract<CreationDetail, { kind: 'directory' }>
type Limits = Directory['limits']

export type CreateFormProps = Readonly<{
  view: CategoryGovernance
  creation: Creatable
  hint: string | null
  creating: Creating
  listed: (name: string) => boolean
}>

const busy = (creating: Creating): boolean =>
  creating.kind === 'sending' || creating.kind === 'unknown'

/** The form a category's creation asks for; the server's answer is the only judgment. */
export function CreateForm({ view, creation, hint, creating, listed }: CreateFormProps) {
  const [name, setName] = useState('')
  const [written, setWritten] = useState<string | undefined>(undefined)
  const [round, setRound] = useState(0)
  const nameBox = useRef<HTMLInputElement>(null)
  const id = useId()
  const trimmed = name.trim()
  const blocked = busy(creating) || trimmed === ''
  const same = trimmed !== '' && listed(trimmed)
  const sameText = `已有同名的 ${trimmed}：提交后会成为它的新版本。`
  const nameAt = creation.kind === 'directory' ? creation.nameAt : undefined
  const differs = written !== undefined && trimmed !== '' && trimmed !== written
  const differsText =
    nameAt === undefined
      ? ''
      : `${nameFileOf(nameAt)} 里写的名字是 ${written ?? ''}，和这里填的不同：服务端不会收下。`
  const nameHints = [same ? sameText : '', differs ? differsText : ''].filter(text => text !== '')
  const filled = useRef<string | undefined>(undefined)
  const picked = (found: string | undefined) => {
    const was = filled.current
    filled.current = found
    setWritten(found)
    if (found === undefined) return
    setName(current => (current.trim() === '' || current.trim() === was ? found : current))
  }
  // A creation that went through empties the form; focus that was in it, or lost, waits in the name.
  useEffect(() => {
    if (creating.kind !== 'done') return
    setName('')
    setWritten(undefined)
    filled.current = undefined
    setRound(count => count + 1)
    const active = document.activeElement
    const box = nameBox.current
    const lost = active === null || active === document.body || box?.form?.contains(active)
    if (lost === true) box?.focus({ preventScroll: true })
  }, [creating])
  return (
    <form
      className="assets-create"
      aria-label="新建"
      {...assetsCreate.props}
      onSubmit={event => event.preventDefault()}
    >
      {hint !== null && <p className="assets-create-hint">{hint}</p>}
      <Field
        id={`${id}-name`}
        label="名字（必填）"
        {...(nameHints.length > 0 && { hint: nameHints.join(' ') })}
      >
        <Input
          ref={nameBox}
          id={`${id}-name`}
          {...(nameHints.length > 0 && { 'aria-describedby': fieldHintId(`${id}-name`) })}
          value={name}
          onChange={event => setName(event.target.value)}
        />
      </Field>
      {creation.kind === 'data' ? (
        <DataBody
          key={round}
          schema={creation.schema}
          blocked={blocked}
          submit={body => view.createFromData(trimmed, body)}
        />
      ) : (
        <DirectoryBody
          key={round}
          limits={creation.limits}
          nameAt={creation.nameAt}
          picked={picked}
          blocked={blocked}
          submit={files => view.createFromDirectory(trimmed, files)}
        />
      )}
      <CreatingLine creating={creating} confirm={view.confirmCreate} />
    </form>
  )
}

function FieldControl({
  field,
  value,
  set,
}: {
  readonly field: FormField
  readonly value: string | boolean | undefined
  readonly set: (value: string | boolean) => void
}): JSX.Element {
  const id = useId()
  const label = `${field.title ?? field.key}${field.required ? '（必填）' : ''}`
  const control = field.control
  switch (control.kind) {
    case 'switch':
      return (
        <label className="assets-create-switch">
          <Switch checked={value === true} onCheckedChange={set} aria-label={label} />
          <span>{label}</span>
        </label>
      )
    case 'pick':
      return (
        <fieldset className="assets-create-pick">
          <legend>{label}</legend>
          <RadioGroup value={typeof value === 'string' ? value : ''} onValueChange={set}>
            {control.values.map(choice => {
              const named = control.names?.get(choice)
              return (
                <label key={choice} className="assets-create-choice">
                  <RadioGroupItem value={choice} aria-label={named?.title ?? choice} />
                  <span>{named?.title ?? choice}</span>
                  {named?.description != null && (
                    <span className="assets-create-choice-text">{named.description}</span>
                  )}
                </label>
              )
            })}
          </RadioGroup>
        </fieldset>
      )
    case 'text':
    case 'number':
      return (
        <Field id={id} label={label}>
          <Input
            id={id}
            inputMode={control.kind === 'number' ? 'decimal' : 'text'}
            value={typeof value === 'string' ? value : ''}
            onChange={event => set(event.target.value)}
          />
        </Field>
      )
  }
}

function DataBody({
  schema,
  blocked,
  submit,
}: {
  readonly schema: JsonValue
  readonly blocked: boolean
  readonly submit: (body: JsonValue) => void
}) {
  const id = useId()
  const form = useMemo(() => formOf(schema), [schema])
  const [entered, setEntered] = useState<Entered>({})
  const [text, setText] = useState('{}')
  const read = form.kind === 'fields' ? bodyOfFields(form.fields, entered) : bodyOfText(text)
  return (
    <>
      {form.kind === 'fields' ? (
        form.fields.map(field => (
          <FieldControl
            key={field.key}
            field={field}
            value={entered[field.key]}
            set={value => setEntered(current => ({ ...current, [field.key]: value }))}
          />
        ))
      ) : (
        <Field id={`${id}-body`} label="正文（JSON）" hint={JSON_HINT}>
          <Textarea
            id={`${id}-body`}
            aria-describedby={fieldHintId(`${id}-body`)}
            value={text}
            onChange={event => setText(event.target.value)}
          />
        </Field>
      )}
      {read.kind === 'invalid' && <p className="assets-create-note">{read.reason}</p>}
      <div className="assets-create-actions">
        <Button
          {...assetsCreateSubmit.props}
          disabled={blocked || read.kind === 'invalid'}
          onClick={() => read.kind === 'body' && submit(read.body)}
        >
          提交
        </Button>
      </div>
    </>
  )
}

const JSON_HINT = '这一类的正文不能逐项填，整份写成一段 JSON。'

const DIRECTORY = { webkitdirectory: '' } as Record<string, string>

/** The path of a file inside the picked directory, without the directory's own name. */
function inside(file: File): string {
  const path = file.webkitRelativePath === '' ? file.name : file.webkitRelativePath
  return path.split('/').slice(1).join('/') || file.name
}

type Picked =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'read'; files: readonly LocalFile[] }>
  | Readonly<{ kind: 'unreadable'; paths: readonly string[] }>

async function pickedOf(list: readonly File[]): Promise<Picked> {
  const read = await Promise.all(
    list.map(file =>
      file.arrayBuffer().then(
        buffer => ({ path: inside(file), bytes: new Uint8Array(buffer) }),
        () => inside(file),
      ),
    ),
  )
  const unreadable = read.filter(item => typeof item === 'string')
  if (unreadable.length > 0) return { kind: 'unreadable', paths: unreadable }
  return { kind: 'read', files: read.filter(item => typeof item !== 'string') }
}

function overLimits(files: readonly LocalFile[], limits: Limits): readonly string[] {
  const total = files.reduce((sum, file) => sum + file.bytes.length, 0)
  const over: string[] = []
  if (files.length > limits.files) over.push(`文件数超过这一类的上限 ${limits.files} 个`)
  for (const file of files)
    if (file.bytes.length > limits.fileBytes)
      over.push(`${file.path} 超过单个文件的上限 ${limits.fileBytes} 字节`)
  if (total > limits.totalBytes) over.push(`总字节超过这一类的上限 ${limits.totalBytes} 字节`)
  return over
}

function DirectoryBody({
  limits,
  nameAt,
  picked: pickedName,
  blocked,
  submit,
}: {
  readonly limits: Limits
  readonly nameAt: Directory['nameAt']
  readonly picked: (written: string | undefined) => void
  readonly blocked: boolean
  readonly submit: (files: readonly LocalFile[]) => void
}) {
  const [picked, setPicked] = useState<Picked>({ kind: 'none' })
  const box = useRef<HTMLInputElement>(null)
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])]
    setPicked({ kind: 'reading' })
    void pickedOf(list).then(read => {
      setPicked(read)
      if (nameAt !== undefined)
        pickedName(read.kind === 'read' ? writtenName(read.files, nameAt) : undefined)
    })
  }
  const files = picked.kind === 'read' ? picked.files : []
  const total = files.reduce((sum, file) => sum + file.bytes.length, 0)
  const over = overLimits(files, limits)
  return (
    <>
      <div className="assets-create-directory">
        <Input
          ref={box}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={choose}
          {...DIRECTORY}
        />
        <Button variant="outline" onClick={() => box.current?.click()}>
          选择目录
        </Button>
        {picked.kind === 'reading' && <LoadingState label="正在读取目录……" />}
        {picked.kind === 'read' && (
          <span className="assets-create-note">{`${files.length} 个文件，共 ${total} 字节`}</span>
        )}
      </div>
      {picked.kind === 'unreadable' && (
        <NoticeLine
          notice={{
            kind: 'refused',
            text: `这些条目读不了，没有提交：${picked.paths.join('、')}。去掉这些再选。`,
          }}
        />
      )}
      {over.length > 0 && (
        <NoticeLine
          notice={{
            kind: 'unavailable',
            text: `${over.join('；')}。服务端多半不收；仍可以提交，以服务端的答复为准。`,
          }}
        />
      )}
      <div className="assets-create-actions">
        <Button
          {...assetsCreateSubmit.props}
          disabled={blocked || picked.kind !== 'read'}
          onClick={() => submit(files)}
        >
          提交
        </Button>
      </div>
    </>
  )
}

function CreatingLine({
  creating,
  confirm,
}: {
  readonly creating: Creating
  readonly confirm: () => void
}) {
  switch (creating.kind) {
    case 'none':
      return null
    case 'sending': {
      const { request, received } = creating
      if (request.kind === 'data') return <LoadingState label="正在提交……" />
      const total = request.manifest.reduce((sum, file) => sum + file.bytes, 0)
      return <LoadingState label={`正在上传……服务端已收 ${received} / ${total} 字节`} />
    }
    case 'done':
      return (
        <p className="assets-create-receipt" role="status">
          {creating.text}
        </p>
      )
    case 'refused':
      return <NoticeLine notice={creating.notice} />
    case 'unknown':
      return (
        <NoticeLine
          notice={creating.notice}
          action={creating.confirming ? undefined : { label: '再确认一次', onClick: confirm }}
        />
      )
  }
}
