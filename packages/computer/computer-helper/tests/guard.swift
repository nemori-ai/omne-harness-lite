import AppKit

/// Two windows that nobody sees: one of an agent, one of the person. Keys of both come to the first.
@main struct Asked {
  static func main() {
    let (agent, person) = (pid_t(CommandLine.arguments[1])!, pid_t(CommandLine.arguments[2])!)
    let ((aim, theirs), (_, own)) = (ready(agent), ready(person))
    if CommandLine.arguments[3] == "after" { return print("agent \(said(theirs)) person \(said(own))") }
    let guards = KeyGuard { person }
    if CommandLine.arguments[3] != "open" { guards.stands(at: agent) }
    usleep(100_000)
    let real = Aim(pid: agent, window: aim.window, bounds: aim.bounds, hands: CGEventSource(stateID: .hidSystemState)!)
    if CommandLine.arguments[3] == "in line" {
      // Of every two the first went astray, and the second was there before it, as where the window server had to catch up.
      guards.inLine {
        usleep(100_000)
        let letters = Array("abcdefghijklmnopqrstuvwxyz")
        for at in stride(from: 0, to: letters.count, by: 2) {
          let (first, second) = (keys(letters[at], real.hands), keys(letters[at + 1], real.hands))
          for event in second { Aim.passes(event, to: person) }
          for event in first { Aim.passes(event, to: agent) }
          usleep(60_000)
        }
      }
    } else if CommandLine.arguments[3] == "leaves" {
      // This program goes while the person writes on: some of it is with the system then, and some is kept here.
      guards.inLine {
        usleep(100_000)
        for letter in "abcdefghijklmnopqrstuvwxyz" { for event in keys(letter, real.hands) { Aim.passes(event, to: person) } }
      }
      guards.endsAll()
      _exit(0)
    } else if CommandLine.arguments[3] == "sent away" {
      // As the system does with the first of them where the machine stood still for longer than it waits.
      for (nth, letter) in "abcdefghijklmnopqrstuvwxyz".enumerated() {
        if nth % 4 == 1, let first = guards.taps[agent]?.first { CGEvent.tapEnable(tap: first, enable: false) }
        if nth % 4 == 3 { guards.standsAgain() }
        for down in [true, false] { real.key(0, text: String(letter), down: down) }
        usleep(4_000)
      }
    } else {
      for (letter, by) in [("a", aim), ("X", real), ("b", aim), ("Y", real), ("c", aim), ("Z", real)] {
        for down in [true, false] {
          by.key(0, text: letter, down: down)
          usleep(12_000)
        }
      }
    }
    // Neither is in front, so what is kept for the person waits as long as anything does.
    usleep(1_000_000)
    print("agent \(said(theirs)) person \(said(own))")
  }
  static func keys(_ letter: Character, _ hands: CGEventSource) -> [CGEvent] {
    [true, false].map { down in
      let event = CGEvent(keyboardEventSource: hands, virtualKey: 0, keyDown: down)!
      let units = Array(String(letter).utf16)
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      event.timestamp = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
      usleep(1_000)
      return event
    }
  }
  static func said(_ field: AXUIElement) -> String { (try? text(field, kAXValueAttribute)) ?? "" }
  static func ready(_ pid: pid_t) -> (Aim, AXUIElement) {
    let app = AXUIElementCreateApplication(pid)
    let window = (try! attribute(app, kAXWindowsAttribute) as! [AXUIElement])[0]
    let aim = Aim(pid: pid, window: numberOf(window)!, bounds: try! Box(window)!.frame)
    aim.becomesKey()
    usleep(150_000)
    let field = field(in: window)!
    AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    usleep(100_000)
    return (aim, field)
  }
  static func field(in one: AXUIElement) -> AXUIElement? {
    if (try? text(one, kAXRoleAttribute)) == kAXTextFieldRole { return one }
    return ((try? children(of: one)) ?? []).lazy.compactMap(field).first
  }
}
