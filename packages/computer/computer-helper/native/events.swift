// Events for one application alone: the pointer, the keyboard and the front of the person stay as they are.
import AppKit

private let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
private func symbol<T>(_ name: String, _: T.Type) -> T? {
  _ = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
  return dlsym(anywhere, name).map { unsafeBitCast($0, to: T.self) }
}
private let postTo = symbol("SLEventPostToPid", (@convention(c) (pid_t, CGEvent) -> Void).self)
private let setWindowPoint = symbol("CGEventSetWindowLocation", (@convention(c) (CGEvent, Double, Double) -> Void).self)
private let postRecord = symbol("SLPSPostEventRecordTo", (@convention(c) (UnsafeRawPointer, UnsafePointer<UInt8>) -> Int32).self)
private let processFor = symbol("GetProcessForPID", (@convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32).self)
private let frontProcess = symbol("_SLPSGetFrontProcess", (@convention(c) (UnsafeMutableRawPointer) -> Int32).self)
private let pidOf = symbol("GetProcessPID", (@convention(c) (UnsafeRawPointer, UnsafeMutablePointer<pid_t>) -> Int32).self)
/// The application the person is at, as the system has it now. What the workspace tells is as old as the last turn of the
/// main thread: a tenth of a second and more, in which keys would go on reaching them.
func frontPid() -> pid_t {
  var (process, pid): (UInt64, pid_t) = (0, 0)
  if frontProcess?(&process) == 0, pidOf?(&process, &pid) == 0, pid > 0 { return pid }
  return NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
}
private let quiet = CGEventSource(stateID: .privateState)
private let windowField = CGEventField(rawValue: 51)!

struct Aim {
  let pid: pid_t
  let window: CGWindowID
  let bounds: CGRect

  static var works: Bool { postTo != nil && setWindowPoint != nil && postRecord != nil && processFor != nil }

  /// `local` is counted from the top left corner of the window. The number of the event never changes: at a new one the
  /// application raises its window over that of the person.
  func mouse(_ type: NSEvent.EventType, at local: CGPoint, count: Int, flags: NSEvent.ModifierFlags) {
    guard
      let event = NSEvent.mouseEvent(
        with: type, location: NSPoint(x: local.x, y: bounds.height - local.y), modifierFlags: flags,
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: Int(window), context: nil, eventNumber: 0,
        clickCount: count, pressure: type == .leftMouseUp ? 0 : 1)?.cgEvent
    else { return }
    send(event, at: local)
  }
  func scroll(x: Int32, y: Int32, at local: CGPoint) {
    let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: y, wheel2: x, wheel3: 0)
    if let event { send(event, at: local) }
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
    guard let event = CGEvent(keyboardEventSource: quiet, virtualKey: code, keyDown: down) else { return }
    event.flags = flags
    if let units = text.map({ Array($0.utf16) }) {
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    postTo?(pid, event)
  }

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
    withUnsafeBytes(of: window.littleEndian) { bytes.replaceSubrange(0x3c..<0x40, with: $0) }
    change(&bytes)
    var process: UInt64 = 0
    guard processFor?(pid, &process) == 0 else { return }
    _ = postRecord?(&process, bytes)
  }
}

private let named: [String: CGKeyCode] = [
  "return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "forward-delete": 117, "home": 115, "end": 119,
  "page-up": 116, "page-down": 121, "left": 123, "right": 124, "down": 125, "up": 126, "f1": 122, "f2": 120, "f3": 99,
  "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
]
private let letters: [Character: CGKeyCode] = [
  "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
  "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27,
  "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41,
  "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
]

struct Key {
  let code: CGKeyCode
  /// What it writes, so that a layout of the person that has the letter elsewhere makes no difference.
  let text: String?

  init?(_ name: String) {
    if let code = named[name] {
      (self.code, text) = (code, nil)
    } else if name.count == 1, let code = letters[Character(name)] {
      (self.code, text) = (code, name)
    } else {
      return nil
    }
  }
}

func flags(_ held: [String]) -> NSEvent.ModifierFlags {
  let known: [String: NSEvent.ModifierFlags] = ["cmd": .command, "shift": .shift, "option": .option, "control": .control]
  return held.reduce(into: []) { flags, name in if let flag = known[name] { flags.insert(flag) } }
}
