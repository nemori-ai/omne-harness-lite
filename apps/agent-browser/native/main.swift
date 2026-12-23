import AppKit
import WebKit

enum Exit: Int32 {
  case disconnected = 0, engine = 93, failed = 94, noDataDirectory = 95, tripped = 96, noChannel = 99
  func now() -> Never {
    Pasteboard.release()
    exit(rawValue)
  }
}

/// Injected beside every page: one script in a world the page cannot see, one in its own.
enum Scripts {
  static let isolated = read("isolated")
  static let page = read("page")
  private static func read(_ name: String) -> String {
    guard
      let url = Bundle.main.url(forResource: name, withExtension: "js"),
      let text = try? String(contentsOf: url, encoding: .utf8)
    else { Exit.failed.now() }
    return text
  }
}

@MainActor final class Host: NSObject, NSApplicationDelegate {
  static let `protocol` = 6
  private enum Phase { case starting, ready, exiting }

  private let channel: Channel
  private var phase = Phase.starting
  private var tabs: [String: Tab] = [:]
  private var identities: [String: Identity] = [:]
  private var proxy: [String: Any]?
  /// A page nobody asked for: the engine's helpers are up by the time the first one is.
  private var warm: Tab?

  init(channel: Channel) { self.channel = channel }

  func applicationDidFinishLaunching(_ notification: Notification) {
    guard Engine.complete, Pasteboard.keepFromPages(unless: { [weak self] in self?.anyShown ?? false })
    else { Exit.engine.now() }
    NSApp.mainMenu = editingMenu()
    let center = NotificationCenter.default
    for name in [
      NSWindow.didBecomeKeyNotification, NSWindow.didChangeOcclusionStateNotification,
      NSWindow.didExposeNotification,
    ] {
      center.addObserver(self, selector: #selector(windowMoved), name: name, object: nil)
    }
    center.addObserver(
      self, selector: #selector(menuOpened), name: NSMenu.didBeginTrackingNotification, object: nil)
    channel.listen(
      { [weak self] raw in MainActor.assumeIsolated { self?.heard(raw) } },
      closed: { Exit.disconnected.now() })
    phase = .ready
    channel.send(["event": "ready", "protocol": Self.protocol])
    warm = Tab(
      identityName: "", identity: Identity(cookiesChanged: {}, storageChanged: {}),
      notices: Notices(page: { _, _ in }, hiddenByPerson: { _ in }))
    warm?.web.loadHTMLString("", baseURL: nil)
  }

  /// The person's own keys work in a window they have; nothing of it is seen while there is none.
  private func editingMenu() -> NSMenu {
    let bar = NSMenu()
    let item = NSMenuItem()
    let menu = NSMenu()
    for (selector, key) in [
      ("undo:", "z"), ("cut:", "x"), ("copy:", "c"), ("paste:", "v"), ("selectAll:", "a"),
      ("performClose:", "w"),
    ] { menu.addItem(withTitle: selector, action: Selector((selector)), keyEquivalent: key) }
    item.submenu = menu
    bar.addItem(item)
    return bar
  }

  // MARK: the seat

  private var anyShown: Bool { tabs.values.contains { $0.isShown } }

  func applicationDidBecomeActive(_ notification: Notification) {
    if !anyShown { trip("became-active") }
  }

  @objc private func windowMoved(_ notification: Notification) {
    guard let window = notification.object as? NSWindow else { return }
    if strayWindows().contains(where: { $0 === window }) { trip("window-shown") }
  }

  /// A list a page opens, by key or from a part its script cannot reach, is a menu of the system. It is ended on the
  /// next turn, before it is drawn: ended within this notice, the system forgets the end and shows the menu.
  @objc private func menuOpened(_ notification: Notification) {
    guard !anyShown, let menu = notification.object as? NSMenu else { return }
    RunLoop.main.perform(inModes: [.eventTracking, .default]) { menu.cancelTrackingWithoutAnimation() }
  }

  /// Windows on the screen that no command put there. What a shown tab opens hangs on its window or is a panel over it.
  private func strayWindows() -> [NSWindow] {
    if anyShown { return [] }
    return NSApp.windows.filter { !($0 is UnseenWindow) && $0.isVisible }
  }

  private func trip(_ which: String) {
    guard phase != .exiting else { return }
    phase = .exiting
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { Exit.tripped.now() }
    channel.send(["event": "trip", "which": which]) { Exit.tripped.now() }
  }

  // MARK: commands

  private func heard(_ raw: Any) {
    guard let request = raw as? [String: Any], let ask = request["ask"] as? Int else { return }
    if phase != .ready {
      return channel.send(["ask": ask, "refused": phase == .starting ? "not-ready" : "exiting"])
    }
    guard let command = request["command"] as? [String: Any], let kind = command["do"] as? String
    else { return channel.send(["ask": ask, "refused": "failed"]) }
    Task {
      do {
        var reply = try await perform(kind, command)
        reply["to"] = kind
        channel.send(["ask": ask, "reply": reply])
      } catch {
        report(kind, command["method"], error)
        channel.send(["ask": ask, "refused": "failed"])
      }
    }
  }

  /// Why a command failed, for the log of whoever started this host. A page's own error says where, never what it held.
  private func report(_ kind: String, _ method: Any?, _ error: Error) {
    let details = (error as NSError).userInfo
    let place = ["WKJavaScriptExceptionLineNumber", "WKJavaScriptExceptionColumnNumber"]
      .compactMap { details[$0] }.map { "\($0)" }.joined(separator: ":")
    let name = (method as? String).map { " \($0.prefix(32))" } ?? ""
    fputs("\(kind)\(name) failed: \((error as NSError).domain) \((error as NSError).code) \(place)\n", stderr)
  }

  private func perform(_ kind: String, _ command: [String: Any]) async throws -> [String: Any] {
    switch kind {
    case "seat": return ["visible": strayWindows().count, "unmuted": 0]
    case "proxy": return try setProxy(command["proxy"])
    case "open", "forget", "export", "import", "export-storage", "import-storage":
      guard let name = command["identity"] as? String else { throw Refused() }
      return try await onIdentity(kind, name, command)
    default:
      guard let target = command["target"] as? String else { throw Refused() }
      return try await onTab(kind, target, command)
    }
  }

  private func onTab(_ kind: String, _ target: String, _ command: [String: Any]) async throws
    -> [String: Any]
  {
    let tab = tabs[target]
    switch kind {
    case "close":
      if let tab { await close(tab) }
      return [:]
    case "hide":
      if let tab, tab.hide() { giveBack() }
      return [:]
    case "show":
      guard let tab else { return ["shown": false] }
      return ["shown": await show(tab)]
    default: break
    }
    guard let tab else { throw Refused() }
    switch kind {
    case "load": return ["outcome": try await tab.load(command).rawValue]
    case "ask":
      guard let method = command["method"] as? String else { throw Refused() }
      return [
        "value": try await tab.ask(
          method, command["args"] as? [Any] ?? [], in: command["frame"] as? String)
      ]
    case "input": return ["known": try await tab.input(command)]
    case "leaving": return ["leaving": tab.isLeaving]
    case "picture": return ["png": try await tab.picture(command)]
    default: throw Refused()
    }
  }

  private func onIdentity(_ kind: String, _ name: String, _ command: [String: Any]) async throws
    -> [String: Any]
  {
    switch kind {
    case "open":
      let tab = Tab(
        identityName: name, identity: identity(name),
        notices: Notices(
          page: { [weak self] target, happened in
            self?.channel.send(["event": "page", "target": target, "happened": happened])
          },
          hiddenByPerson: { [weak self] target in
            self?.giveBack()
            self?.channel.send(["event": "window", "target": target])
          }))
      tabs[tab.target] = tab
      return ["target": tab.target]
    case "forget":
      for tab in tabs.values where tab.identityName == name { await close(tab, keeping: false) }
      if let gone = identities.removeValue(forKey: name) {
        await gone.store.removeData(
          ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
      }
      return [:]
    case "export": return ["cookies": await identity(name).exportCookies()]
    case "import":
      await identity(name).importCookies(command["cookies"] as? [[String: Any]] ?? [])
      return [:]
    case "export-storage":
      for tab in tabs.values where tab.identityName == name { await tab.capture() }
      return ["origins": identity(name).kept.map { ["origin": $0.key, "items": $0.value] }]
    default:
      let origins = command["origins"] as? [[String: Any]] ?? []
      let pairs = origins.compactMap { each -> (String, [String: String])? in
        guard let origin = each["origin"] as? String, let items = each["items"] as? [String: String]
        else { return nil }
        return (origin, items)
      }
      identity(name).seed(Dictionary(pairs) { _, last in last })
      for tab in tabs.values where tab.identityName == name { tab.plantSeeds() }
      return [:]
    }
  }

  private func identity(_ name: String) -> Identity {
    if let known = identities[name] { return known }
    let made = Identity(
      cookiesChanged: { [weak self] in self?.channel.send(["event": "cookies", "identity": name]) },
      storageChanged: { [weak self] in self?.channel.send(["event": "storage", "identity": name]) })
    if let proxy, let rules = proxies(proxy) { made.store.proxyConfigurations = rules }
    identities[name] = made
    return made
  }

  private func setProxy(_ value: Any?) throws -> [String: Any] {
    let next = value as? [String: Any]
    let rules = next.map(proxies)
    if let rules, rules == nil { throw Refused() }
    proxy = next
    for identity in identities.values { identity.store.proxyConfigurations = (rules ?? []) ?? [] }
    return [:]
  }

  private func close(_ tab: Tab, keeping: Bool = true) async {
    tabs[tab.target] = nil
    let shown = tab.hide()
    if keeping { await tab.capture() }
    tab.close()
    if shown { giveBack() }
  }

  /// True once the window is on the screen and this app is in front.
  private func show(_ tab: Tab) async -> Bool {
    NSApp.unhideWithoutActivation()
    tab.show()
    NSApp.activate(ignoringOtherApps: true)
    for _ in 0..<100 where tab.isShown && !(NSApp.isActive && tab.windows.contains { $0.isVisible }) {
      try? await Task.sleep(for: .milliseconds(20))
    }
    return tab.isShown
  }

  private func giveBack() {
    if !anyShown { NSApp.hide(nil) }
  }
}

setvbuf(stdout, nil, _IONBF, 0)
guard let channel = Channel(descriptor: 3) else { Exit.noChannel.now() }
let prefix = "--omne-host-data="
let data = CommandLine.arguments.first { $0.hasPrefix(prefix) }?.dropFirst(prefix.count)
guard let data, data.hasPrefix("/") else { Exit.noDataDirectory.now() }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let host = MainActor.assumeIsolated { Host(channel: channel) }
app.delegate = host
app.run()
