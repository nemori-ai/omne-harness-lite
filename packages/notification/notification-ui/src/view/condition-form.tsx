import {
  AddIcon,
  Button,
  CloseIcon,
  Field,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import { conditionOf, type Attribute, type Filter } from '../model/preferences-machine.ts'

export type ConditionFormProps = Readonly<{
  id: string
  label: string
  attributes: readonly Attribute[]
  onAdd: (filter: Filter) => void
  onClose: () => void
}>

/** One condition on one attribute a type declares: one value, or several the attribute is one of. */
export function ConditionForm({
  id,
  label,
  attributes,
  onAdd,
  onClose,
}: ConditionFormProps): JSX.Element {
  const [attribute, setAttribute] = useState(attributes[0]!.name)
  const [values, setValues] = useState<readonly string[]>([''])
  const condition = conditionOf(attribute, values)
  const written = (at: number, value: string) =>
    setValues(values.map((was, index) => (index === at ? value : was)))
  return (
    <form
      className="notification-subscriptions-condition"
      aria-label={label}
      onSubmit={event => {
        event.preventDefault()
        if (condition !== null) onAdd([condition])
      }}
    >
      <Field id={`${id}-attribute`} label="属性">
        <Select value={attribute} onValueChange={setAttribute}>
          <SelectTrigger id={`${id}-attribute`} aria-label="属性">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {attributes.map(known => (
              <SelectItem key={known.name} value={known.name}>
                {known.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${id}-value`} label="值">
        <div className="notification-subscriptions-values">
          {values.map((value, at) => (
            <Input
              key={at}
              {...(at === 0 ? { id: `${id}-value` } : {})}
              aria-label="值"
              value={value}
              onChange={event => written(at, event.target.value)}
            />
          ))}
          <IconButton
            label="再加一个值"
            size="icon-compact"
            onClick={() => setValues([...values, ''])}
          >
            <AddIcon aria-hidden="true" />
          </IconButton>
        </div>
      </Field>
      <div className="notification-subscriptions-line">
        <Button type="submit" disabled={condition === null}>
          确定
        </Button>
        <IconButton label="关闭" size="icon-compact" onClick={onClose}>
          <CloseIcon aria-hidden="true" />
        </IconButton>
      </div>
    </form>
  )
}
