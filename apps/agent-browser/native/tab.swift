import AppKit
import WebKit

let pageSize = NSSize(width: 1280, height: 800)

enum Arrival: String { case arrived, failed, unknown }

struct Notices {
  let page: (String, [String: Any]) -> Void
  let hiddenByPerson: (String) -> Void
}

struct Refused: Error {}

/// One page of the agent. Its view sits in a window nobody sees, and moves to a real one only while the person has it.
@MainActor final class Tab: NSObject {
  static let world = WKContentWorld.world(name: "omne")
  private static let loadLimit = Duration.seconds(30)

  let target = UUID().uuidString
  let identityName: String
  let identity: Identity
  let web: WKWebView
  private let notices: Notices
  private let unseen = UnseenWindow(size: pageSize)
  /// What the two scripts beside the page call the word that seals it; no page is told.
  private let sealing = "omne-\(UUID().uuidString)"
  private var seen: NSWindow?
  private var popups: [NSWindow] = []
  private var frames: [String: (view: WKWebView, frame: WKFrameInfo)] = [:]
  private var seeds: [String: [String: String]] = [:]
  private var loading: (id: Int, settle: (Arrival) -> Void)?
  private var loads = 0
  private var departing: WKNavigation?
  private var reported: String?
  private var watching: NSKeyValueObservation?

  var isShown: Bool { seen?.contentView === web }
  /// Whether the page is on its way to another that has not come yet.
  var isLeaving: Bool { departing != nil }
  var windows: [NSWindow] { (seen.map { [$0] } ?? []) + popups }

  init(identityName: String, identity: Identity, notices: Notices) {
    self.identityName = identityName
    self.identity = identity
    self.notices = notices
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = identity.store
    configuration.applicationNameForUserAgent = Engine.name
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.preferences.isElementFullscreenEnabled = false
    configuration.preferences.inactiveSchedulingPolicy = .none
    web = WKWebView(frame: NSRect(origin: .zero, size: pageSize), configuration: configuration)
    super.init()
    web.configuration.userContentController.add(Relay(self), contentWorld: Self.world, name: "omne")
    adopt(web)
    installScripts()
    seat()
    watching = web.observe(\.url) { [weak self] _, _ in
      MainActor.assumeIsolated { self?.urlChanged() }
    }
  }

  private func adopt(_ view: WKWebView) {
    view.uiDelegate = self
    view.navigationDelegate = self
    Engine.silence(view)
  }

  private func seat() {
    web.frame = NSRect(origin: .zero, size: pageSize)
    unseen.contentView = web
    unseen.makeFirstResponder(web)
  }

  private func installScripts() {
    let controller = web.configuration.userContentController
    controller.removeAllUserScripts()
    let state: [String: Any] = ["sealed": !isShown, "sealing": sealing, "seeds": seeds]
    let data = try? JSONSerialization.data(withJSONObject: state)
    let json = data.flatMap { String(data: $0, encoding: .utf8) } ?? "undefined"
    let source = "globalThis.__omneStart = \(json);\n\(Scripts.isolated)"
    controller.addUserScript(
      WKUserScript(
        source: "globalThis.__omneSealing = \"\(sealing)\";\n\(Scripts.page)",
        injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page))
    controller.addUserScript(
      WKUserScript(
        source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: Self.world))
  }

  func close() {
    settle(.failed)
    watching = nil
    closePopups()
    seen?.orderOut(nil)
    seen = nil
    web.configuration.userContentController.removeAllScriptMessageHandlers()
    web.uiDelegate = nil
    web.navigationDelegate = nil
    web.stopLoading()
    unseen.contentView = nil
    unseen.close()
  }

  // MARK: what the driver does

  func load(_ fields: [String: Any]) async throws -> Arrival {
    settle(.unknown)
    loads += 1
    let id = loads
    let began: Bool
    if let text = fields["url"] as? String {
      guard let url = URL(string: text) else { return .failed }
      began = web.load(URLRequest(url: url)) != nil
    } else {
      switch fields["go"] as? String {
      case "back": began = web.goBack() != nil
      case "forward": began = web.goForward() != nil
      case "reload": began = web.reload() != nil
      default: throw Refused()
      }
    }
    guard began else { return .failed }
    return await withCheckedContinuation { continuation in
      loading = (id, { continuation.resume(returning: $0) })
      Task { [weak self] in await self?.watchLoad(id) }
    }
  }

  /// A move within one document tells its delegate nothing, so an idle view ends the wait as well.
  private func watchLoad(_ id: Int) async {
    let clock = ContinuousClock()
    let began = clock.now
    var idle = 0
    while loading?.id == id {
      try? await Task.sleep(for: .milliseconds(50))
      idle = web.isLoading ? 0 : idle + 1
      if idle >= 6 { return settle(.arrived, id) }
      if clock.now - began > Self.loadLimit { return settle(.unknown, id) }
    }
  }

  private func settle(_ arrival: Arrival, _ id: Int? = nil) {
    guard let waiting = loading, id == nil || waiting.id == id else { return }
    loading = nil
    waiting.settle(arrival)
  }

  func ask(_ method: String, _ args: [Any], in document: String?) async throws -> Any {
    var frame: WKFrameInfo?
    if let document {
      guard let known = frames[document], known.view === web else { throw Refused() }
      frame = known.frame
    }
    let body = "return JSON.stringify([await globalThis.__omne[method](...args)])"
    let value = try await web.callAsyncJavaScript(
      body, arguments: ["method": method, "args": args], in: frame, contentWorld: Self.world)
    guard
      let text = value as? String,
      let carried = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [Any],
      let answer = carried.first
    else { throw Refused() }
    return answer
  }

  func input(_ fields: [String: Any]) async throws -> Bool {
    let point = NSPoint(x: fields["x"] as? Double ?? 0, y: fields["y"] as? Double ?? 0)
    switch fields["act"] as? String {
    case "move": Input.move(web, point)
    case "click":
      Input.click(web, point)
      await Engine.pressesTaken(web)
    case "text": Input.type(web, fields["text"] as? String ?? "")
    case "key": return Input.press(web, fields["key"] as? String ?? "")
    default: throw Refused()
    }
    return true
  }

  func picture(_ fields: [String: Any]) async throws -> String {
    guard
      let x = fields["x"] as? Double, let y = fields["y"] as? Double,
      let width = fields["width"] as? Double, let height = fields["height"] as? Double,
      let scale = fields["scale"] as? Double, width >= 1, height >= 1, scale > 0, scale <= 2
    else { throw Refused() }
    let configuration = WKSnapshotConfiguration()
    configuration.rect = NSRect(x: x, y: y, width: width, height: height)
    configuration.afterScreenUpdates = false
    let image = try await web.takeSnapshot(configuration: configuration)
    let size = NSSize(width: max(1, (width * scale).rounded()), height: max(1, (height * scale).rounded()))
    guard
      let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let context = NSGraphicsContext(bitmapImageRep: bitmap)
    else { throw Refused() }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    image.draw(in: NSRect(origin: .zero, size: size))
    NSGraphicsContext.restoreGraphicsState()
    guard let png = bitmap.representation(using: .png, properties: [:]) else { throw Refused() }
    return png.base64EncodedString()
  }

  // MARK: the login state a page keeps

  func capture() async {
    for (view, frame) in frames.values where isWeb(frame.request.url) {
      let taken = try? await view.callAsyncJavaScript(
        "return JSON.stringify(globalThis.__omne.storage())", arguments: [:], in: frame,
        contentWorld: Self.world)
      if let text = taken as? String { recordStorage(text, frame) }
    }
  }

  private func recordStorage(_ text: String, _ frame: WKFrameInfo) {
    let items = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: String]
    let security = frame.securityOrigin
    let port = security.port == 0 ? "" : ":\(security.port)"
    let origin = originOf(URL(string: "\(security.`protocol`)://\(security.host)\(port)"))
    if let origin, let items { identity.record(origin, items) }
  }

  func plantSeeds() {
    for frame in frames.values.map(\.frame) {
      if let origin = originOf(frame.request.url) { stage(origin) }
    }
  }

  private func stage(_ origin: String) {
    guard let seed = identity.takeSeed(origin) else { return }
    seeds[origin] = seed
    installScripts()
    for (view, frame) in frames.values where originOf(frame.request.url) == origin {
      view.callAsyncJavaScript(
        "globalThis.__omne.fill(seed)", arguments: ["seed": seed], in: frame, in: Self.world)
    }
  }

  // MARK: the window the person has

  func show() {
    let window = seen ?? makeSeen()
    if window.contentView !== web {
      unseen.contentView = NSView()
      window.contentView = web
    }
    setSealed(false)
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.title = web.title ?? ""
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
  }

  private func makeSeen() -> NSWindow {
    let window = NSWindow(
      contentRect: NSRect(origin: .zero, size: pageSize),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.collectionBehavior = [.fullScreenNone]
    window.delegate = self
    window.center()
    seen = window
    return window
  }

  /// Back out of sight. False when the person did not have it.
  func hide() -> Bool {
    guard isShown, let window = seen else { return false }
    closePopups()
    window.contentView = NSView()
    window.orderOut(nil)
    seat()
    setSealed(true)
    Task { await capture() }
    return true
  }

  private func setSealed(_ sealed: Bool) {
    installScripts()
    for (view, frame) in frames.values {
      view.callAsyncJavaScript(
        "globalThis.__omne.seal(sealed)", arguments: ["sealed": sealed], in: frame, in: Self.world)
    }
  }

  private func closePopups() {
    for popup in popups { discard(popup) }
    popups = []
  }

  private func discard(_ popup: NSWindow) {
    if let view = popup.contentView as? WKWebView {
      view.uiDelegate = nil
      view.navigationDelegate = nil
      frames = frames.filter { $0.value.view !== view }
    }
    popup.delegate = nil
    popup.contentView = nil
    popup.orderOut(nil)
  }

  // MARK: what a page tells

  private func tell(_ happened: [String: Any]) { notices.page(target, happened) }

  func tellRefused(_ kind: String, _ url: URL?) {
    tell(["kind": kind, "url": String((url?.absoluteString ?? "").prefix(Limits.url))])
  }

  private func urlChanged() {
    if !web.isLoading { reportURL() }
  }

  private func reportURL() {
    guard let url = web.url?.absoluteString, url != reported else { return }
    reported = url
    tell(["kind": "navigated", "url": String(url.prefix(Limits.url))])
  }

  fileprivate func heard(_ message: WKScriptMessage) {
    guard
      let view = message.webView, let fields = message.body as? [String: Any],
      let kind = fields["kind"] as? String
    else { return }
    let main = view === web && message.frameInfo.isMainFrame
    if kind == "hello" || kind == "ready" || kind == "active" { identity.touched() }
    switch kind {
    case "hello":
      if main { frames = frames.filter { $0.value.view !== web } }
      if let document = fields["document"] as? String {
        frames[document] = (view, message.frameInfo)
      }
    case "bye":
      if let document = fields["document"] as? String { frames[document] = nil }
    case "ready": if main { settle(.arrived) }
    case "storage":
      if let text = fields["items"] as? String { recordStorage(text, message.frameInfo) }
    case "copy-refused", "chooser-refused": tell(["kind": kind])
    case "permission-refused":
      tell(["kind": kind, "permission": String((fields["permission"] as? String ?? "").prefix(64))])
    default: break
    }
  }
}

/// Holds its tab weakly: a content controller keeps its handlers for as long as it lives.
final class Relay: NSObject, WKScriptMessageHandler {
  private weak var tab: Tab?
  init(_ tab: Tab) { self.tab = tab }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    MainActor.assumeIsolated { tab?.heard(message) }
  }
}

extension Tab: NSWindowDelegate {
  func windowShouldClose(_ window: NSWindow) -> Bool {
    if window === seen { return putAwayByPerson() }
    popups.removeAll { $0 === window }
    discard(window)
    return false
  }

  func windowDidMiniaturize(_ notification: Notification) {
    if notification.object as? NSWindow === seen { _ = putAwayByPerson() }
  }

  private func putAwayByPerson() -> Bool {
    if hide() { notices.hiddenByPerson(target) }
    return false
  }
}

extension Tab: WKNavigationDelegate {
  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async
    -> WKNavigationActionPolicy
  {
    guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { return .cancel }
    if action.shouldPerformDownload { return downloads(url) }
    if let origin = originOf(url) { stage(origin) }
    if ["http", "https", "about", "blob", "data"].contains(scheme) { return .allow }
    tell(["kind": "permission-refused", "permission": "openExternal"])
    return .cancel
  }

  func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse) async
    -> WKNavigationResponsePolicy
  {
    let disposition = (response.response as? HTTPURLResponse)?
      .value(forHTTPHeaderField: "Content-Disposition")?.lowercased()
    if response.canShowMIMEType && disposition?.hasPrefix("attachment") != true { return .allow }
    return downloads(response.response.url) == .download ? .download : .cancel
  }

  private func downloads(_ url: URL?) -> WKNavigationActionPolicy {
    if isShown { return .download }
    tellRefused("download-refused", url)
    return .cancel
  }

  func webView(_ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(
    _ view: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload
  ) {
    download.delegate = self
  }

  func webView(_ view: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    if view === web { departing = navigation }
  }

  private func departed(_ navigation: WKNavigation!) {
    if departing === navigation { departing = nil }
  }

  func webView(_ view: WKWebView, didCommit navigation: WKNavigation!) {
    departed(navigation)
    if view === web { reportURL() }
  }

  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    identity.touched()
    if view === web { settle(.arrived) }
  }

  func webView(
    _ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
  ) {
    departed(navigation)
    if view === web && (error as NSError).code != NSURLErrorCancelled { settle(.failed) }
  }

  /// Certificates of a server are the system's to judge; nothing of the person's keychain answers anything.
  func webView(_ view: WKWebView, respondTo challenge: URLAuthenticationChallenge) async
    -> (URLSession.AuthChallengeDisposition, URLCredential?)
  {
    challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
      ? (.performDefaultHandling, nil) : (.rejectProtectionSpace, nil)
  }
}

extension Tab {
  /// The key under which the engine wraps the keys a page asks it to keep. Without one from here it would look in the
  /// person's keychain for its own.
  @objc(_webCryptoMasterKeyForWebView:completionHandler:)
  func masterKey(for view: WKWebView, completionHandler: @escaping (NSData) -> Void) {
    completionHandler(identity.masterKey as NSData)
  }

  @objc(_webCryptoMasterKeyForWebView:)
  func masterKey(for view: WKWebView) -> NSData { identity.masterKey as NSData }
}

extension Tab: WKDownloadDelegate {
  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String
  ) async -> URL? {
    guard isShown, let seen else { return nil }
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    guard await panel.beginSheetModal(for: seen) == .OK, let url = panel.url else { return nil }
    try? FileManager.default.removeItem(at: url)
    return url
  }
}

extension Tab: WKUIDelegate {
  func webView(
    _ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    let url = action.request.url
    guard isShown, isWeb(url) || url == nil || url?.scheme == "about" || url?.absoluteString == ""
    else {
      tellRefused("window-refused", url)
      return nil
    }
    let popup = WKWebView(
      frame: NSRect(x: 0, y: 0, width: 560, height: 700), configuration: configuration)
    adopt(popup)
    let window = NSWindow(
      contentRect: popup.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered,
      defer: false)
    window.isReleasedWhenClosed = false
    window.collectionBehavior = [.fullScreenNone]
    window.contentView = popup
    window.delegate = self
    window.center()
    popups.append(window)
    window.makeKeyAndOrderFront(nil)
    return popup
  }

  func webViewDidClose(_ view: WKWebView) {
    guard let window = popups.first(where: { $0.contentView === view }) else { return }
    popups.removeAll { $0 === window }
    discard(window)
  }

  private func dialog(_ message: String) {
    tell(["kind": "dialog-closed", "message": String(message.prefix(Limits.message))])
  }

  func webView(
    _ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo
  ) async { dialog(message) }

  func webView(
    _ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo
  ) async -> Bool {
    dialog(message)
    return false
  }

  func webView(
    _ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
    initiatedByFrame frame: WKFrameInfo
  ) async -> String? {
    dialog(prompt)
    return nil
  }

  func webView(
    _ view: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
    initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
  ) async -> WKPermissionDecision {
    tell(["kind": "permission-refused", "permission": "media"])
    return .deny
  }

  func webView(
    _ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo
  ) async -> [URL]? {
    guard isShown, let seen else {
      tell(["kind": "chooser-refused"])
      return nil
    }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    return await panel.beginSheetModal(for: seen) == .OK ? panel.urls : nil
  }
}
