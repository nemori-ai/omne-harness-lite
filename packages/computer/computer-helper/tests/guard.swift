import AppKit

/// Two windows that nobody sees: one of an agent, one of the person. Keys of both come to the first. `behind`: only the
/// person writes, and what they press after the first few comes to their own window by itself, as it does once they are in front.
@main struct Asked {
  static func main() {
    let (agent, person) = (pid_t(CommandLine.arguments[1])!, pid_t(CommandLine.arguments[2])!)
    let ((aim, theirs), (home, own)) = (ready(agent), ready(person))
    let guards = KeyGuard { person }
    if CommandLine.arguments[3] != "open" { guards.stands(at: agent) }
    usleep(100_000)
    let real = Aim(pid: agent, window: aim.window, bounds: aim.bounds, hands: CGEventSource(stateID: .hidSystemState)!)
    let direct = Aim(pid: person, window: home.window, bounds: home.bounds, hands: CGEventSource(stateID: .hidSystemState)!)
    let isBehind = CommandLine.arguments[3] == "behind"
    for (letter, by) in isBehind ? [("a", real), ("b", real), ("c", direct), ("d", direct), ("e", real), ("f", direct)] : [("a", aim), ("X", real), ("b", aim), ("Y", real), ("c", aim), ("Z", real)] {
      for down in [true, false] {
        by.key(0, text: letter, down: down)
        usleep(12_000)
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
