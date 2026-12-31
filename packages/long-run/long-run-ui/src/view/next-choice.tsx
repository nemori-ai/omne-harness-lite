import {
  Button,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  ProcessIcon,
  Switch,
  IconButton,
} from '@omne-harness/ui-kit'
import { useId, useSyncExternalStore } from 'react'
import type { NextSession } from '../model/next.ts'
import { longRunNext } from '../parts.ts'

export function WhatComes() {
  return (
    <ul className="long-run-comes">
      <li>
        <b>长程</b>：你说的每句话都记着去向，右侧多一页能随时看。
      </li>
      <li>
        <b>不限交接次数</b>：写满了就换一段接着做，不会停下。
      </li>
    </ul>
  )
}

/** Beside 新建会话: whether the next new session is a long run. */
export function NextChoice({ next, tenant }: Readonly<{ next: NextSession; tenant: string }>) {
  const isOn = useSyncExternalStore(next.subscribe, () => next.isOn(tenant))
  const name = useId()
  const why = useId()
  return (
    <Popover>
      <PopoverTrigger asChild>
        {isOn ? (
          <Button
            variant="ghost"
            size="compact"
            aria-label="下一个新会话开长程"
            className="long-run-next"
            data-on
            {...longRunNext.props}
          >
            <ProcessIcon aria-hidden="true" />
            长程
          </Button>
        ) : (
          <IconButton label="新会话开不开长程" {...longRunNext.props}>
            <ProcessIcon aria-hidden="true" />
          </IconButton>
        )}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="long-run-paper">
        <div className="long-run-paper-head">
          <PopoverTitle id={name}>下一个新会话开「长程」</PopoverTitle>
          <Switch
            checked={isOn}
            aria-labelledby={name}
            aria-describedby={why}
            onCheckedChange={on => next.set(tenant, on)}
          />
        </div>
        <p>要干上几天几周的事，就开它。</p>
        <p id={why}>打开会替那段对话写下两样，开了不能关：</p>
        <WhatComes />
        <p className="long-run-meta">实验功能，会多花一些核对的钱。只管下一个新会话。</p>
      </PopoverContent>
    </Popover>
  )
}
