// The hand of the testbed: watches the seat, types as the person, or plants disturbances. One mode a run.
import AppKit
import ApplicationServices

leaveIfOver()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let person = pid_t(number("person", 0))
let seconds = number("seconds", 60)

func finish(_ code: Int32 = 0) -> Never {
  log.write("done")
  exit(code)
}

/// With `touch`, a real hand ends this program by itself, without waiting for the guard to come round to it.
let mode = argument("mode")
let endsItself = ["act", "person", "guard"].contains(mode ?? "")
endsWhenTold { if !endsItself { exit(0) } }
if argument("touch") == "yes" && !Hands.shared.watch({ Hands.shared.touch() }) {
  log.write("stopped", ["why": "the real keyboard and pointer cannot be watched"])
  exit(77)
}
let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "a trial")
log.write("begun", ["pid": Int(getpid())])

switch mode {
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
    let gap = UInt32(number("gap", 60))
    if let what = argument("until-told") {
      DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { Hands.shared.stop("its time is up") }
      typeUntilTold(into: person, gapMs: gap, han: what == "han")
    } else {
      typeAsPerson(Int(number("keys", 100)), into: person, gapMs: gap)
    }
    finish()
  }
case "guard":
  let standing = Guard()
  standing.stand()
  endsWhenTold { standing.close("told to end", lettingGoMs: 80) }
case "act":
  guard let data = argument("plan").flatMap({ try? Data(contentsOf: URL(fileURLWithPath: $0)) }),
    let plan = try? JSONDecoder().decode(Plan.self, from: data)
  else {
    log.write("stopped", ["why": "no plan that can be read"])
    exit(64)
  }
  Thread.detachNewThread {
    Actor(plan).all()
    finish()
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { Hands.shared.stop("it took too long") }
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
case "stream":
  let squares = Squares(x: number("x", 0), y: number("y", 0))
  Task {
    do { try await watchLive(UInt32(number("window", 0)), squares: squares, for: seconds) } catch {
      log.write("stopped", ["why": "\(error)"])
    }
    finish()
  }
case "try":
  let what = argument("what") ?? ""
  let target = pid_t(number("target", 0))
  guard let window = windows().first(where: { $0.id == UInt32(number("window", 0)) }) else {
    log.write("stopped", ["why": "no such window"])
    exit(2)
  }
  let (from, to) = (CGPoint(x: number("x", 0), y: number("y", 0)), CGPoint(x: number("x2", 0), y: number("y2", 0)))
  Thread.detachNewThread {
    if argument("key") == "yes" { Target(pid: target, window: window).becomesKey() }
    tryOut(what, on: Target(pid: target, window: window), from: from, to: to, times: Int(number("times", 20)))
    finish()
  }
default: exit(64)
}
app.run()
