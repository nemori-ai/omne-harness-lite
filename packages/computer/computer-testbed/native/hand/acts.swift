// Sends one application events that nobody else gets: the pointer of the person stays where it is.
import AppKit

private let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
func symbol<T>(_ name: String, _: T.Type) -> T? {
  _ = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
  return dlsym(anywhere, name).map { unsafeBitCast($0, to: T.self) }
}
private let postTo = symbol("SLEventPostToPid", (@convention(c) (pid_t, CGEvent) -> Void).self)
private let setWindowPoint = symbol("CGEventSetWindowLocation", (@convention(c) (CGEvent, Double, Double) -> Void).self)

private let postRecord = symbol("SLPSPostEventRecordTo", (@convention(c) (UnsafeRawPointer, UnsafePointer<UInt8>) -> Int32).self)
private let processFor = symbol("GetProcessForPID", (@convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32).self)
private let quiet = CGEventSource(stateID: .privateState)
private let windowField = CGEventField(rawValue: 51)!

struct Target {
  let pid: pid_t
  let window: Seen

  /// `local` is counted from the top left corner of the window. The number of the event never changes: at a new one the
  /// application raises its window over that of the person.
  func mouse(
    _ type: NSEvent.EventType, at local: CGPoint, pressure: Float = 0, count: Int = 1, flags: NSEvent.ModifierFlags = []
  ) {
    guard
      let event = NSEvent.mouseEvent(
        with: type, location: NSPoint(x: local.x, y: window.bounds.height - local.y), modifierFlags: flags,
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: Int(window.id), context: nil, eventNumber: 0,
        clickCount: type == .mouseMoved ? 0 : count, pressure: pressure)?.cgEvent
    else { return }
    send(event, at: local)
  }
  func scroll(_ lines: Int32, at local: CGPoint) {
    guard
      let event = CGEvent(
        scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0)
    else { return }
    send(event, at: local)
  }
  /// Makes the window the one that has the keyboard inside its own application, which then takes itself for active; no
  /// other application is told, and nothing is raised.
  func becomesKey(waitMs: UInt32 = 200) {
    record { $0[0x08] = 0x0d; $0[0x8a] = 1 }
    for step in [UInt8(1), 2] {
      record {
        $0[0x08] = step
        $0[0x3a] = 0x10
        for at in [0x14, 0x1c, 0x24, 0x2c] { $0.replaceSubrange(at..<at + 4, with: [0x80, 0x84, 0x2e, 0xc1]) }
      }
    }
    usleep(waitMs * 1000)
  }
  func rests() { record { $0[0x08] = 0x0d; $0[0x8a] = 2 } }
  func key(_ code: CGKeyCode, flags: CGEventFlags = [], text: String? = nil, down: Bool) {
    guard let event = CGEvent(keyboardEventSource: quiet, virtualKey: code, keyDown: down) else { return }
    event.flags = flags
    if let units = text.map({ Array($0.utf16) }) {
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    postTo?(pid, event)
  }
  private func record(_ change: (inout [UInt8]) -> Void) {
    var bytes = [UInt8](repeating: 0, count: 0xf8)
    bytes[0x04] = 0xf8
    withUnsafeBytes(of: window.id.littleEndian) { bytes.replaceSubrange(0x3c..<0x40, with: $0) }
    change(&bytes)
    var process: UInt64 = 0
    guard processFor?(pid, &process) == 0 else { return }
    _ = postRecord?(&process, bytes)
  }

  private func send(_ event: CGEvent, at local: CGPoint) {
    event.location = CGPoint(x: window.bounds.minX + local.x, y: window.bounds.minY + local.y)
    setWindowPoint?(event, local.x, local.y)
    event.setIntegerValueField(windowField, value: Int64(window.id))
    event.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window.id))
    event.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window.id))
    postTo?(pid, event)
    usleep(12_000)
  }
}

func tryOut(_ what: String, on target: Target, from: CGPoint, to: CGPoint, times: Int) {
  let along = (0...8).map { step in
    CGPoint(x: from.x + (to.x - from.x) * Double(step) / 8, y: from.y + (to.y - from.y) * Double(step) / 8)
  }
  for at in 0..<times {
    log.write("try", ["what": what, "at": at])
    let back = at % 2 == 1
    let path = back ? along.reversed() : along
    // A selection is dropped first: what is selected already would be carried away, not selected anew.
    if what == "select" {
      target.mouse(.leftMouseDown, at: CGPoint(x: to.x + 150, y: to.y), pressure: 1)
      target.mouse(.leftMouseUp, at: CGPoint(x: to.x + 150, y: to.y))
      usleep(350_000)
    }
    switch what {
    case "scroll": target.scroll(back ? 40 : -40, at: from)
    case "hover":
      target.mouse(.mouseMoved, at: from)
      target.mouse(.mouseMoved, at: to)
    case "click":
      target.mouse(.leftMouseDown, at: from, pressure: 1)
      target.mouse(.leftMouseUp, at: from)
    default:
      target.mouse(.leftMouseDown, at: path[0], pressure: 1)
      for point in path.dropFirst() { target.mouse(.leftMouseDragged, at: point, pressure: 1) }
      target.mouse(.leftMouseUp, at: path.last!)
    }
    usleep(180_000)
    log.write("tried", ["what": what, "at": at])
  }
}
