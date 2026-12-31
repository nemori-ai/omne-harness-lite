import AppKit

/// Two windows that nobody sees: one of an agent, one of the person. Keys of both come to the first.
@main struct Asked {
  static func main() {
    let (agent, person) = (pid_t(CommandLine.arguments[1])!, pid_t(CommandLine.arguments[2])!)
    let ((aim, theirs), (_, own)) = (ready(agent), ready(person))
    let guards = KeyGuard { person }
    if CommandLine.arguments[3] != "open" { guards.stands(at: agent) }
    usleep(100_000)
    let real = Aim(pid: agent, window: aim.window, bounds: aim.bounds, hands: CGEventSource(stateID: .hidSystemState)!)
    if CommandLine.arguments[3] == "sent away" {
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
