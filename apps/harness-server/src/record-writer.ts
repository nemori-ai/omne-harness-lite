export type S0Record = { readonly kind: string } & Readonly<Record<string, unknown>>

export type TextSink = Readonly<{ write(text: string): unknown }>

export type RecordWriter = ((record: unknown) => void) &
  Readonly<{ writeRawLine?(line: string): void; flush?(): void }>

export function recordLineWriter(sink: TextSink): RecordWriter {
  let buffered = ''
  let flushing = false
  const flush = () => {
    flushing = false
    if (buffered === '') return
    const chunk = buffered
    buffered = ''
    sink.write(chunk)
  }
  const writeRawLine = (line: string) => {
    if (sink === process.stdout) {
      buffered += line
      if (buffered.length >= 32_768) {
        flush()
      } else if (!flushing) {
        flushing = true
        setImmediate(flush)
      }
      return
    }
    sink.write(line)
  }
  return Object.assign(
    (record: unknown) => {
      flush()
      sink.write(`${JSON.stringify(record)}\n`)
    },
    { writeRawLine, flush },
  )
}

export function lineWriter(sink: TextSink): (line: string) => void {
  return line => {
    sink.write(`${line}\n`)
  }
}
