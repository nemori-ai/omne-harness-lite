// Events for one application alone: the pointer, the keyboard and the front of the person stay as they are.
import AppKit

private let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
private func symbol<T>(_ name: String, _: T.Type) -> T? {
  _ = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
  return dlsym(anywhere, name).map { unsafeBitCast($0, to: T.self) }
}
func skyLight<T>(_ name: String) -> T? { symbol(name, T.self) }
private let postTo = symbol("SLEventPostToPid", (@convention(c) (pid_t, CGEvent) -> Void).self)
private let setWindowPoint = symbol("CGEventSetWindowLocation", (@convention(c) (CGEvent, Double, Double) -> Void).self)
private let postRecord = symbol("SLPSPostEventRecordTo", (@convention(c) (UnsafeRawPointer, UnsafePointer<UInt8>) -> Int32).self)
private let processFor = symbol("GetProcessForPID", (@convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32).self)
private let frontProcess = symbol("_SLPSGetFrontProcess", (@convention(c) (UnsafeMutableRawPointer) -> Int32).self)
private let setFront = symbol("_SLPSSetFrontProcessWithOptions", (@convention(c) (UnsafeRawPointer, CGWindowID, UInt32) -> Int32).self)
private let pidOf = symbol("GetProcessPID", (@convention(c) (UnsafeRawPointer, UnsafeMutablePointer<pid_t>) -> Int32).self)
/// The application the person is at, as the system has it now. What the workspace tells is as old as the last turn of the
/// main thread: a tenth of a second and more, in which keys would go on reaching them.
func frontPid() -> pid_t {
  var (process, pid): (UInt64, pid_t) = (0, 0)
  if frontProcess?(&process) == 0, pidOf?(&process, &pid) == 0, pid > 0 { return pid }
  return NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
}
/// Puts an application of the person back in front, asked of the window server itself: whatever they type meanwhile would go
/// to whoever took it. No window of it is raised.
/// The answer does not say whether it did: asked again so soon, the system is asked the long way as well.
func givesFront(to pid: pid_t, again: Bool) {
  var process: UInt64 = 0
  let isGiven = processFor?(pid, &process) == 0 && setFront?(&process, 0, 0x600) == 0
  // The system may refuse this one, so it is never the only one that is tried.
  if again || !isGiven { NSRunningApplication(processIdentifier: pid)?.activate(options: []) }
}
private let windowField = CGEventField(rawValue: 51)!

/// An application that is clicked asks the window server to put its window before the others, unless one was put there after
/// that click. So a click that says it is of the time when the machine started leaves every window where it is; and it is no
/// older than any page, some of which pass over what is older than they are.
private enum LongAgo {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var began: [pid_t: Double] = [:]
  /// Pages ask for it later, once they know that nothing is dragged, and then it goes by the number of the click alone: by its
  /// time only where the window that was put before the others last is still there. Minus one is any click.
  static let number = -2
  /// Between the press and what follows it lies as long as there really does.
  static func time(of type: NSEvent.EventType, _ pid: pid_t) -> Double {
    let now = ProcessInfo.processInfo.systemUptime
    return lock.withLock {
      if type == .leftMouseDown { began[pid] = now }
      defer { if type == .leftMouseUp { began[pid] = nil } }
      return 0.001 + now - (began[pid] ?? now)
    }
  }
}

struct Aim {
  let pid: pid_t
  let window: CGWindowID
  let bounds: CGRect
  /// Whatever faces whoever works in it, where that is not the window itself: there the keys go, and what is done on it.
  var front: Front?
  /// On the screen of the person: a press there leaves the window under whatever lies over it.
  var staysUnder = false
  /// The keyboard and the pointer it is done with: nothing that the person or anybody else holds down is held in it.
  var hands = Aim.hands

  /// One for all: the system keeps a page of memory for each that is made, also after it is let go.
  static let hands = CGEventSource(stateID: .privateState)!
  static func passes(_ event: CGEvent, to pid: pid_t) { postTo?(pid, event) }
  static var works: Bool { postTo != nil && setWindowPoint != nil && postRecord != nil && processFor != nil }

  /// `local` is counted from the top left corner of the window. The number of the event never changes: at a new one the
  /// application raises its window over that of the person.
  func mouse(_ type: NSEvent.EventType, at place: CGPoint, count: Int, flags: NSEvent.ModifierFlags) {
    let (aim, local) = faced(place)
    aim.sends(type, at: local, count: count, flags: flags)
  }
  /// The same place, of whatever is there.
  private func faced(_ local: CGPoint) -> (Aim, CGPoint) {
    let at = CGPoint(x: bounds.minX + local.x, y: bounds.minY + local.y)
    guard let front, front.bounds.contains(at) else { return (self, local) }
    let aim = Aim(pid: front.pid, window: front.window, bounds: front.bounds, staysUnder: staysUnder)
    return (aim, CGPoint(x: at.x - front.bounds.minX, y: at.y - front.bounds.minY))
  }
  private func sends(_ type: NSEvent.EventType, at local: CGPoint, count: Int, flags: NSEvent.ModifierFlags) {
    guard
      let event = NSEvent.mouseEvent(
        with: type, location: NSPoint(x: local.x, y: bounds.height - local.y), modifierFlags: flags,
        timestamp: staysUnder ? LongAgo.time(of: type, pid) : ProcessInfo.processInfo.systemUptime, windowNumber: Int(window), context: nil,
        eventNumber: staysUnder ? LongAgo.number : 0,
        clickCount: count, pressure: type == .leftMouseUp ? 0 : 1)?.cgEvent
    else { return }
    // Made by its kind alone it says that it is of the first button, and an application opens no menu for that.
    if [.rightMouseDown, .rightMouseUp, .rightMouseDragged].contains(type) {
      event.setIntegerValueField(.mouseEventButtonNumber, value: Int64(CGMouseButton.right.rawValue))
    }
    send(event, at: local)
  }
  /// `number`: what the window server calls the window by where it says that a pointer came into it.
  func enters(_ number: Int, at local: CGPoint) {
    let event = NSEvent.enterExitEvent(
      with: .mouseEntered, location: NSPoint(x: local.x, y: bounds.height - local.y), modifierFlags: [],
      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: Int(window), context: nil, eventNumber: 0, trackingNumber: number,
      userData: nil)?.cgEvent
    if let event { send(event, at: local) }
  }
  func scroll(x: Int32, y: Int32, at place: CGPoint, flags: CGEventFlags = []) {
    let (aim, local) = faced(place)
    guard let event = Aim.wheel(from: hands, x: x, y: y) else { return }
    event.flags = flags
    aim.send(event, at: local)
  }
  static func wheel(from hands: CGEventSource, x: Int32, y: Int32) -> CGEvent? {
    let event = CGEvent(scrollWheelEvent2Source: hands, units: .pixel, wheelCount: 2, wheel1: y, wheel2: x, wheel3: 0)
    event?.flags = []
    return event
  }
  private func send(_ event: CGEvent, at local: CGPoint) {
    event.location = CGPoint(x: bounds.minX + local.x, y: bounds.minY + local.y)
    setWindowPoint?(event, local.x, local.y)
    for field in [windowField, .mouseEventWindowUnderMousePointer, .mouseEventWindowUnderMousePointerThatCanHandleThisEvent] {
      event.setIntegerValueField(field, value: Int64(window))
    }
    postTo?(pid, event)
  }

  func key(_ code: CGKeyCode, flags: CGEventFlags = [], text: String? = nil, down: Bool) {
    guard let event = CGEvent(keyboardEventSource: hands, virtualKey: code, keyDown: down) else { return }
    event.flags = flags
    if let units = text.map({ Array($0.utf16) }) {
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    postTo?(front?.pid ?? pid, event)
  }

  /// Does it with these held down, each pressed and let go of by itself as on a keyboard: an application that keeps count of
  /// what is held goes by that alone, and by nothing that a key says of itself.
  func holding(_ held: CGEventFlags, _ work: (CGEventFlags) throws -> Void) rethrows {
    let keys = Aim.modifiers.filter { held.contains($0.flag) }
    var now: CGEventFlags = []
    for one in keys {
      now.formUnion([one.flag, one.left])
      key(one.code, flags: now, down: true)
    }
    defer {
      for one in keys.reversed() {
        now.subtract([one.flag, one.left])
        key(one.code, flags: now, down: false)
      }
    }
    try work(now.union(held))
  }
  /// `left`: which of the two there are on a keyboard.
  private static let modifiers: [(flag: CGEventFlags, left: CGEventFlags, code: CGKeyCode)] = [
    (.maskControl, CGEventFlags(rawValue: 0x1), 59), (.maskAlternate, CGEventFlags(rawValue: 0x20), 58),
    (.maskShift, CGEventFlags(rawValue: 0x2), 56), (.maskCommand, CGEventFlags(rawValue: 0x8), 55),
  ]
  /// None is held any more, whatever was before.
  func holdsNone() { for one in Aim.modifiers { key(one.code, down: false) } }

  /// Makes this window the one that has the keyboard inside its own application, which then takes itself for active. No
  /// other application is told, and nothing is raised.
  func becomesKey() {
    record { $0[0x08] = 0x0d; $0[0x8a] = 1 }
    for step in [UInt8(1), 2] {
      record {
        $0[0x08] = step
        $0[0x3a] = 0x10
        // Far off every window: at a place that is no number some applications close the window.
        for at in [0x14, 0x1c, 0x24, 0x2c] { $0.replaceSubrange(at..<at + 4, with: [0x80, 0x84, 0x2e, 0xc1]) }
      }
    }
  }
  func rests() { record { $0[0x08] = 0x0d; $0[0x8a] = 2 } }

  private func record(_ change: (inout [UInt8]) -> Void) {
    var bytes = [UInt8](repeating: 0, count: 0xf8)
    bytes[0x04] = 0xf8
    withUnsafeBytes(of: (front?.key ?? window).littleEndian) { bytes.replaceSubrange(0x3c..<0x40, with: $0) }
    change(&bytes)
    var process: UInt64 = 0
    guard processFor?(pid, &process) == 0 else { return }
    _ = postRecord?(&process, bytes)
  }
}
