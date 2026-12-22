// The hand of the testbed: watches the seat, types as the person, or plants disturbances. One mode a run.
import AppKit
import ApplicationServices

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let person = pid_t(number("person", 0))
let seconds = number("seconds", 60)

func finish(_ code: Int32 = 0) -> Never {
  log.write("done")
  exit(code)
}

switch argument("mode") {
case "status":
  log.write("status", ["accessibility": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess()])
  finish()
case "witness":
  guard AXIsProcessTrusted() else {
    log.write("stopped", ["why": "no accessibility"])
    exit(77)
  }
  let witness = Witness(everyMs: 5)
  witness.start()
  DispatchQueue.main.asyncAfter(deadline: .now() + seconds) {
    witness.stop()
    finish()
  }
case "person":
  Thread.detachNewThread {
    typeAsPerson(Int(number("keys", 100)), into: person, gapMs: UInt32(number("gap", 60)))
    finish()
  }
case "plant":
  Task { @MainActor in
    await Planter(person: person, other: pid_t(number("other", 0))).all()
    finish()
  }
case "look":
  let text = argument("places") ?? "{}"
  let places = (try? JSONDecoder().decode([String: [Double]].self, from: Data(text.utf8))) ?? [:]
  let boxes = places.mapValues { CGRect(x: $0[0], y: $0[1], width: $0[2], height: $0[3]) }
  Task {
    do { try await look(at: UInt32(number("window", 0)), places: boxes) } catch {
      log.write("stopped", ["why": "\(error)"])
    }
    finish()
  }
default: exit(64)
}
app.run()
