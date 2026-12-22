import type { JSX } from 'react'

export function SectionTitle(props: {
  readonly title: string
  readonly count?: number
}): JSX.Element {
  return (
    <h3 className="notification-section-title">
      {props.title}
      {props.count === undefined ? null : (
        <>
          {' '}
          <span className="notification-section-count">{props.count}</span>
        </>
      )}
    </h3>
  )
}
