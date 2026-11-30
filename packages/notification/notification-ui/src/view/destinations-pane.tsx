import {
  Ago,
  Button,
  DeleteIcon,
  Field,
  InlineConfirm,
  InlineNotice,
  Input,
  ReadBlock,
  Section,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  type SegmentedOption,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useState, type JSX } from 'react'
import {
  attachmentOf,
  channelsOf,
  destinationLanding,
  destinationsOf,
  latestAddOf,
  type Destination,
  type MinLevel,
} from '../model/preferences-machine.ts'
import {
  notificationPreferencesAddDestination,
  notificationPreferencesDestination,
} from '../parts.ts'
import { Landed } from './landed.tsx'
import { blockReadOf, type PaneProps } from './pane.ts'

const MIN_LEVELS: readonly SegmentedOption<MinLevel>[] = [
  { value: 'weak', label: '弱' },
  { value: 'strong', label: '强' },
]

function DestinationRow({
  props,
  item,
}: Readonly<{ props: PaneProps; item: Destination }>): JSX.Element {
  const { driver, state } = props
  const channel = channelsOf(state).find(known => known.name === item.channel)
  const named = `${channel?.label ?? item.channel} ${item.address}`
  const held = attachmentOf(state, destinationLanding(item.id))
  const busy = held?.kind === 'pending' || undefined
  return (
    <li className="notification-destinations-row" {...notificationPreferencesDestination.props}>
      <div className="notification-destinations-line">
        <span className="notification-destinations-name">{channel?.label ?? item.channel}</span>
        <span className="notification-destinations-quiet">{item.address}</span>
        <span className="notification-destinations-level" aria-busy={busy}>
          <Segmented
            label={`${named}的最低强度`}
            value={item.minLevel}
            options={MIN_LEVELS}
            onValueChange={minLevel =>
              driver.write({ kind: 'change-destination', id: item.id, minLevel })
            }
          />
        </span>
        <Switch
          aria-label={`启用${named}`}
          aria-busy={busy}
          checked={item.state === 'enabled'}
          onCheckedChange={enabled =>
            driver.write({ kind: 'change-destination', id: item.id, enabled })
          }
        />
        {item.builtin ? null : (
          <InlineConfirm
            aria-label={`删掉${named}`}
            confirmLabel="删掉"
            tone="danger"
            onConfirm={() => driver.write({ kind: 'remove-destination', id: item.id })}
          >
            <DeleteIcon aria-hidden="true" />
          </InlineConfirm>
        )}
      </div>
      {item.blockedSince === null ? null : (
        <InlineNotice tone="caution">
          <p>
            投递受阻 · <Ago at={encodeInstant(item.blockedSince)} />
          </p>
        </InlineNotice>
      )}
      <Landed held={held} />
    </li>
  )
}

function AddDestination({ props }: Readonly<{ props: PaneProps }>): JSX.Element {
  const channels = channelsOf(props.state)
  const [picked, setPicked] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [minLevel, setMinLevel] = useState<MinLevel>('strong')
  if (channels.length === 0)
    return <p className="notification-destinations-quiet">现在没有可加的渠道</p>
  const channel = channels.find(known => known.name === picked) ?? channels[0]!
  const held = latestAddOf(props.state)
  const add = () => {
    props.driver.write({ kind: 'add-destination', channel: channel.name, address, minLevel })
    setAddress('')
  }
  return (
    <form
      className="notification-destinations-add"
      aria-label="加一个去处"
      {...notificationPreferencesAddDestination.props}
      onSubmit={event => {
        event.preventDefault()
        add()
      }}
    >
      <Field
        id="notification-destinations-channel"
        label="渠道"
        {...(channel.leavesSystem ? { hint: '会把内容送出这套系统' } : {})}
      >
        <Select value={channel.name} onValueChange={setPicked}>
          <SelectTrigger id="notification-destinations-channel" aria-label="渠道">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {channels.map(known => (
              <SelectItem key={known.name} value={known.name}>
                {known.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="notification-destinations-address" label="地址">
        <Input
          id="notification-destinations-address"
          value={address}
          placeholder={channel.addressHint}
          onChange={event => setAddress(event.target.value)}
        />
      </Field>
      <Segmented
        label="新去处的最低强度"
        value={minLevel}
        options={MIN_LEVELS}
        onValueChange={setMinLevel}
      />
      <Button type="submit" aria-busy={held?.kind === 'pending' || undefined}>
        加上
      </Button>
      <Landed held={held} />
    </form>
  )
}

export function DestinationsPane(props: PaneProps): JSX.Element {
  return (
    <ReadBlock
      read={blockReadOf(props.state.destinations)}
      onRetry={() => props.driver.retry('destinations')}
    >
      {() => {
        const list = destinationsOf(props.state)
        return (
          <div className="notification-destinations">
            {list.length === 0 ? (
              <p className="notification-destinations-quiet">还没有去处</p>
            ) : (
              <ul className="notification-destinations-list">
                {list.map(item => (
                  <DestinationRow key={item.id} props={props} item={item} />
                ))}
              </ul>
            )}
            <Section id="notification-destinations-add" title="加一个去处">
              <AddDestination props={props} />
            </Section>
          </div>
        )
      }}
    </ReadBlock>
  )
}
