import AppKit

/// The stop the person has at hand. It is in the menu bar while a window is in use or a lock stands, and it stops by itself:
/// nobody else has to answer for that.
@MainActor final class StopMenu: NSObject {
  private let stops: Stops
  private let box: LockBox
  private let say: ([String: Any]) -> Void
  private var item: NSStatusItem?
  private let awake = Awake()
  private var use: (windows: Int, apps: [String]) = (0, [])
  private var lifting = false
  /// Pressed, and on no disk yet, neither here nor with the server.
  private var unkept: Set<String> = []

  init(_ stops: Stops, _ box: LockBox, say: @escaping ([String: Any]) -> Void) {
    (self.stops, self.box, self.say) = (stops, box, say)
    super.init()
    for name in box.all { stops.mark(name) }
    draw()
  }

  func shows(windows: Int, apps: [String]) {
    use = (windows, apps)
    draw()
  }
  func mark(_ name: String) {
    stops.mark(name)
    draw()
  }
  /// The server has it now, and it is no longer for this program to remember.
  func unbox(_ name: String) {
    box.take(name)
    unkept.remove(name)
    draw()
  }
  /// The helper before this one may have kept a lock while this one was starting already.
  func recalls() {
    for name in box.all where !stops.marks.contains(name) {
      stops.mark(name)
      say(["event": "pressed", "lock": name])
    }
    draw()
  }
  func clear(_ name: String) {
    stops.clear(name)
    box.take(name)
    unkept.remove(name)
    draw()
  }

  @objc func stopAll() {
    guard stops.marks.isEmpty else { return }
    let name = "all-\(UUID().uuidString.lowercased())"
    stops.mark(name)
    if !box.put(name) { unkept.insert(name) }
    say(["event": "pressed", "lock": name])
    draw()
  }
  @objc func liftAll() {
    lifting = true
    say(["event": "lift", "locks": stops.marks])
    draw()
  }

  private func draw() {
    let locked = !stops.marks.isEmpty
    if !locked { lifting = false }
    awake.holds(use.windows > 0 && !locked)
    guard locked || use.windows > 0 else {
      if let item { NSStatusBar.system.removeStatusItem(item) }
      return item = nil
    }
    let shown = item ?? NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    item = shown
    let words = locked ? "omne 已停手" : "omne 正在用这台电脑上的应用"
    shown.button?.image = NSImage(systemSymbolName: locked ? "hand.raised.slash.fill" : "hand.raised", accessibilityDescription: words)
    shown.button?.toolTip = words
    shown.menu = menu(locked)
  }

  private func menu(_ locked: Bool) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    let apps = use.apps.isEmpty ? "\(use.windows) 扇窗口" : use.apps.joined(separator: "、")
    let stopped = unkept.isEmpty ? "已停手：看与动都不做，直到你解锁" : "已停手，但没能存盘：omne 重启之后要再按一次"
    line(menu, locked ? stopped : "正在用：\(apps)", nil)
    menu.addItem(.separator())
    if locked {
      line(menu, lifting ? "正在解锁…" : "全部解锁", lifting ? nil : #selector(liftAll))
    } else {
      line(menu, "全部熔断", #selector(stopAll))
    }
    return menu
  }
  /// As the person does it: by the line of the menu itself, and only while that can be chosen.
  func picks(_ title: String) -> Bool {
    guard let menu = item?.menu, let at = menu.items.firstIndex(where: { $0.title == title && $0.isEnabled }) else { return false }
    menu.performActionForItem(at: at)
    return true
  }
  private func line(_ menu: NSMenu, _ title: String, _ action: Selector?) {
    let line = NSMenuItem(title: title, action: action, keyEquivalent: "")
    line.target = self
    line.isEnabled = action != nil
    menu.addItem(line)
  }
}
