import type { JSX } from 'react'

export function SectionTitle(props: { readonly title: string }): JSX.Element {
  return <h3 className="notification-section-title">{props.title}</h3>
}
