const SHORTEST = 8

/** A secret as an answer may repeat it: as sent, in an address, or inside a JSON text. A part this short is a word such as Bearer. */
const formsOf = (value: string): readonly string[] =>
  value
    .split(/\s+/u)
    .filter(part => part.length >= SHORTEST)
    .flatMap(part => [part, encodeURIComponent(part), JSON.stringify(part).slice(1, -1)])

/** Takes what a request carried as its credential out of what the peer answers: an answer is shown to people and to a model. */
export function concealing(secrets: readonly string[]): (text: string) => string {
  const forms = [...new Set(secrets.flatMap(formsOf))].sort((a, b) => b.length - a.length)
  return text => forms.reduce((shown, form) => shown.replaceAll(form, '***'), text)
}
