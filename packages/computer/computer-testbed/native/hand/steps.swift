// Carries out what a trial planned, one try after another, and says when it did what. It never says whether it worked:
// that is for the window and the witness.
import AppKit
import ApplicationServices

struct Plan: Decodable {
  struct Try: Decodable {
    let at: Int
    let prepare: [Step]
    let steps: [Step]
  }
  let target: pid_t
  let window: UInt32
  let log: String
  let person: pid_t
  let personLog: String
  let settleMs: UInt32
  let tries: [Try]
}
struct Step: Decodable {
  let act: String
  var on: Name?
  var spot: [Double]?
  var to: [Double]?
  var count: Int?
  var flags: [String]?
  var text: String?
  var code: UInt16?
  var ms: UInt32?
  var name: String?
  var value: Double?
  var yes: Bool?
  var many: [Int]?
  var path: [String]?
  var order: String?
}
struct Stopped: Error { let why: String }

final class Actor {
  private let plan: Plan
  private var orders = 0
  init(_ plan: Plan) { self.plan = plan }

  func all() {
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1)
    do {
      for one in plan.tries {
        do {
          for step in one.prepare { try take(step) }
        } catch let error as Failed {
          log.write("unprepared", ["at": one.at, "why": error.why])
          continue
        }
        log.write("try", ["at": one.at].merging(stands()) { mine, _ in mine })
        do {
          for step in one.steps { try take(step) }
        } catch let error as Failed { log.write("failed", ["at": one.at, "why": error.why]) }
        try wait(plan.settleMs)
        log.write("tried", ["at": one.at])
      }
      try wait(1500)
      log.write("watched")
    } catch {
      log.write("halted", ["why": (error as? Stopped)?.why ?? "\(error)"])
      // It sends no key and no click; without it the application would go on taking itself for active.
      try? target().rests()
    }
  }
  private struct Failed: Error { let why: String }

  private func go() throws {
    if let why = Hands.shared.stopped { throw Stopped(why: why) }
    let front = frontPid()
    if front != plan.person && front != plan.target && front != 0 { throw Stopped(why: "a stranger came to the front") }
  }
  private func wait(_ ms: UInt32) throws {
    let until = nowNs() + UInt64(ms) * 1_000_000
    repeat {
      try go()
      usleep(min(5_000, UInt32((until - min(until, nowNs())) / 1000) + 100))
    } while nowNs() < until
  }

  private func stands() -> [String: Any] {
    let all = windows()
    guard let mine = all.firstIndex(where: { $0.id == plan.window }) else { return ["covered": -1] }
    let box = all[mine].bounds
    let over = all[..<mine].filter { $0.pid == plan.person && $0.layer == 0 }.map { $0.bounds.intersection(box) }
    let covered = over.filter { !$0.isNull }.map { $0.width * $0.height }.max() ?? 0
    return ["covered": covered / (box.width * box.height), "over": over.count]
  }
  private func target() throws -> Target {
    guard let window = windows().first(where: { $0.id == plan.window }) else { throw Failed(why: "the window is not on the screen") }
    return Target(pid: plan.target, window: window)
  }
  private func part(_ step: Step) throws -> AXUIElement {
    guard let name = step.on, let found = name.find(in: plan.target) else { throw Failed(why: "no such part") }
    return found
  }
  private func spot(_ step: Step, _ target: Target) throws -> CGPoint {
    if let at = step.spot { return CGPoint(x: at[0], y: at[1]) }
    guard let box = boxOf(try part(step)) else { throw Failed(why: "the part has no place") }
    return CGPoint(x: box.midX - target.window.bounds.minX, y: box.midY - target.window.bounds.minY)
  }

  private func take(_ step: Step) throws {
    try go()
    switch step.act {
    case "wait": try wait(step.ms ?? 100)
    case "order": try order(step.order ?? "{}", log: plan.log, to: plan.target)
    case "forward": try forward()
    case "person": try order(step.order ?? "{}", log: plan.personLog, to: plan.person)
    case "steal": try steal()
    case "give-back": try giveBack(step.name ?? "activate")
    case "turn": try target().becomesKey(waitMs: 60)
    case "rest": try target().rests()
    case "click": try click(step)
    case "drag": try drag(step)
    case "scroll":
      let target = try target()
      target.scroll(Int32(step.value ?? -40), at: try spot(step, target))
    case "type": try write(step.text ?? "", gapMs: step.ms ?? 24)
    case "key": try strike(step.code ?? 0, step.flags)
    case "read-keys": try readKeys(step)
    case "tree": log.write("tree", ["parts": tree(plan.target)])
    case "open": try openFile(step.path?.first ?? "")
    default: try ask(step)
    }
  }

  private func order(_ words: String, log path: String, to pid: pid_t) throws {
    orders += 1
    var order = (try? JSONSerialization.jsonObject(with: Data(words.utf8))) as? [String: Any] ?? [:]
    order["n"] = orders
    try JSONSerialization.data(withJSONObject: order).write(to: URL(fileURLWithPath: path + ".order"), options: .atomic)
    log.write("ordered", ["n": orders, "to": Int(pid)])
    kill(pid, SIGUSR2)
    try wait(120)
  }
  private func forward() throws {
    try order("{\"forward\":true}", log: plan.personLog, to: plan.person)
    guard frontPid() != plan.person else { return }
    log.write("gave-back")
    NSRunningApplication(processIdentifier: plan.person)?.activate(options: [])
    try wait(400)
    if frontPid() != plan.person { throw Failed(why: "the front did not go back to the person") }
  }

  /// The application acted on takes the front, as some do by themselves: nobody in the background could put it there.
  private func steal() throws {
    try order("{\"steal\":true}", log: plan.log, to: plan.target)
    for _ in 0..<40 where frontPid() != plan.target { try wait(50) }
    log.write("stole", ["yes": frontPid() == plan.target])
    try wait(400)
  }
  private func giveBack(_ way: String) throws {
    guard let person = NSRunningApplication(processIdentifier: plan.person), let place = person.bundleURL else {
      throw Failed(why: "the person is gone")
    }
    log.write("giving", ["way": way])
    if way == "activate" {
      person.activate(options: [])
    } else {
      NSWorkspace.shared.openApplication(at: place, configuration: NSWorkspace.OpenConfiguration())
    }
  }

  private func click(_ step: Step) throws {
    let target = try target()
    let at = try spot(step, target)
    let flags = try pressed(step.flags)
    for count in 1...(step.count ?? 1) {
      try go()
      target.mouse(.leftMouseDown, at: at, pressure: 1, count: count, flags: flags)
      target.mouse(.leftMouseUp, at: at, count: count, flags: flags)
    }
  }
  private func pressed(_ names: [String]?) throws -> NSEvent.ModifierFlags {
    try (names ?? []).reduce(into: []) { flags, name in
      let known: [String: NSEvent.ModifierFlags] = ["command": .command, "shift": .shift]
      guard let flag = known[name] else { throw Failed(why: "no modifier \(name)") }
      flags.insert(flag)
    }
  }
  private func drag(_ step: Step) throws {
    let target = try target()
    let from = try spot(step, target)
    guard let end = step.to else { throw Failed(why: "a drag to nowhere") }
    target.mouse(.leftMouseDown, at: from, pressure: 1)
    var last = from
    // The button goes up again whatever happens on the way.
    defer { target.mouse(.leftMouseUp, at: last) }
    for part in 1...12 {
      try go()
      let share = Double(part) / 12
      last = CGPoint(x: from.x + (end[0] - from.x) * share, y: from.y + (end[1] - from.y) * share)
      target.mouse(.leftMouseDragged, at: last, pressure: 1)
    }
  }
  private func write(_ text: String, gapMs: UInt32) throws {
    let target = try target()
    for character in text {
      try go()
      log.write("sent")
      for down in [true, false] {
        target.key(0, text: String(character), down: down)
        usleep(gapMs * 500)
      }
    }
  }
  private func strike(_ code: UInt16, _ names: [String]?) throws {
    let target = try target()
    let flags = CGEventFlags(rawValue: UInt64(try pressed(names).rawValue))
    for down in [true, false] {
      target.key(code, flags: flags, down: down)
      usleep(12_000)
    }
  }

  /// After each key, asks where the caret is until it moved or 100 ms have passed.
  private func readKeys(_ step: Step) throws {
    let (target, part) = (try target(), try part(step))
    var was = caret(part)
    for at in 0..<(step.count ?? 25) {
      try go()
      let sent = nowNs()
      target.key(0, text: letters[at % letters.count].0, down: true)
      var (reads, now) = (0, was)
      repeat {
        now = caret(part)
        reads += 1
        if now == was { usleep(1_000) }
      } while now == was && nowNs() - sent < 100_000_000
      let seen = nowNs()
      target.key(0, text: letters[at % letters.count].0, down: false)
      log.write("caret", ["n": at, "sent": sent, "seen": seen, "moved": now != was, "reads": reads, "is": now])
      was = now
    }
  }
  private func caret(_ part: AXUIElement) -> Int {
    var range = CFRange(location: -1, length: 0)
    if let value = attribute(part, kAXSelectedTextRangeAttribute) { AXValueGetValue(value as! AXValue, .cfRange, &range) }
    return range.location
  }

  private func openFile(_ path: String) throws {
    guard let app = NSRunningApplication(processIdentifier: plan.target)?.bundleURL else { throw Failed(why: "the application is gone") }
    let quietly = NSWorkspace.OpenConfiguration()
    quietly.activates = false
    quietly.addsToRecentItems = false
    NSWorkspace.shared.open([URL(fileURLWithPath: path)], withApplicationAt: app, configuration: quietly) { opened, error in
      log.write("answer", ["act": "open", "pid": Int(opened?.processIdentifier ?? 0), "error": error.map { "\($0)" } ?? ""])
    }
  }

  private func ask(_ step: Step) throws {
    let answer: AXError
    switch step.act {
    case "wake":
      let app = AXUIElementCreateApplication(plan.target)
      answer = AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    case "menu":
      guard let item = menuItem(plan.target, step.path ?? []) else { throw Failed(why: "no such command") }
      log.write("enabled", ["yes": attribute(item, kAXEnabledAttribute) as? Bool ?? false])
      answer = AXUIElementPerformAction(item, kAXPressAction as CFString)
    case "perform":
      let part = try part(step)
      let listed = actionsOf(part)
      guard let action = listed.first(where: { $0 == step.name || $0.hasPrefix("Name:\(step.name ?? "?")\n") }) else {
        throw Failed(why: "it lists \(listed)")
      }
      answer = AXUIElementPerformAction(part, action as CFString)
    case "set": answer = try set(step)
    case "frame": answer = try frame(step)
    default: throw Failed(why: "nobody here can \(step.act)")
    }
    log.write("answer", ["act": step.act, "code": Int(answer.rawValue)])
  }
  private func set(_ step: Step) throws -> AXError {
    let part = try part(step)
    let name = step.name ?? kAXValueAttribute
    let value: CFTypeRef
    if name == "AXSelectedRows" {
      let rows = attribute(part, kAXRowsAttribute) as? [AXUIElement] ?? []
      let wanted = (step.many ?? []).filter { $0 < rows.count }
      value = wanted.map { rows[$0] } as CFArray
    } else if let range = step.many {
      var range = CFRange(location: range[0], length: range[1])
      value = AXValueCreate(.cfRange, &range)!
    } else if let yes = step.yes {
      value = yes as CFBoolean
    } else if let text = step.text {
      value = text as CFString
    } else {
      value = (step.value ?? 0) as CFNumber
    }
    return AXUIElementSetAttributeValue(part, name as CFString, value)
  }
  private func frame(_ step: Step) throws -> AXError {
    let part = try part(step)
    guard let box = step.to, box.count == 4 else { throw Failed(why: "no frame to go to") }
    var (point, size) = (CGPoint(x: box[0], y: box[1]), CGSize(width: box[2], height: box[3]))
    let moved = AXUIElementSetAttributeValue(part, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &point)!)
    let sized = AXUIElementSetAttributeValue(part, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &size)!)
    return moved == .success ? sized : moved
  }
}
