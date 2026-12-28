import { Disclosure } from '@omne-harness/ui-kit'

/** What a program, git or an agent said of something, as it was, for whoever asks to see it. */
export function RawWords({ raw }: Readonly<{ raw: string | null }>) {
  return raw === null ? null : (
    <Disclosure label="看原话" className="workspace-raw">
      <pre>{raw}</pre>
    </Disclosure>
  )
}
