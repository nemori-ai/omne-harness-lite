// Asks every record that has no recording once, and keeps what was asked, what came back and what was
// read of it in tests/fixtures/records/<name>/<revision>/record.json. It sends through a local
// forwarder that adds the credential, so no key is read here. Run from this package:
//   node --conditions=source --experimental-strip-types tests/live/capture-records.ts <forwarder origin and path>
import { captureReadingRecords } from '@omne-harness/pi-ai-transport/testing'
import { ACCOUNTING, FAMILIES, ROOT } from '../support/recordings.ts'

const [origin] = process.argv.slice(2)
if (origin === undefined) throw new Error('no forwarder named')
const told = await captureReadingRecords(FAMILIES, ROOT, ACCOUNTING, async (path, body) => {
  const headers = { 'content-type': 'application/json' }
  const answered = await fetch(`${origin}/${path}`, { method: 'POST', headers, body })
  return answered.text()
})
for (const line of told) console.log(line)
