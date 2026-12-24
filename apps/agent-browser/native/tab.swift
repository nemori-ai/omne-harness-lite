import AppKit
import WebKit

let pageSize = NSSize(width: 1280, height: 800)

enum Arrival: String { case arrived, failed, unknown }

/// Whom a tab tells: what its page did by itself, and what whoever watches it is shown.
struct Notices {
  let page: (String, [String: Any]) -> Void
  let live: (String, [String: Any]) -> Void
  /// A page opened a window: the tab of it, or nil when there is no room.
  let opened: (Tab, WKWebViewConfiguration) -> Tab?
}

struct Refused: Error {}

/// One page. Its view sits in a window nobody sees: the person sees its pictures and gives their input as commands.
@MainActor final class Tab: NSObject {
  static let world = WKContentWorld.world(name: "omne")
  /// Pixels of the picture to a pixel of the page.
  static let fineness = 2.0
  private static let loadLimit = Duration.seconds(30)

  let target = UUID().uuidString
  let identityName: String
  let identity: Identity
  let web: WKWebView
  private let isOpened: Bool
  private let notices: Notices
  private let unseen = UnseenWindow(size: pageSize)
  /// What the two scripts beside the page call the word that seals it; no page is told.
  private let sealing = "omne-\(UUID().uuidString)"
  private var frames: [String: WKFrameInfo] = [:]
  private var seeds: [String: [String: String]] = [:]
  private var loading: (id: Int, settle: (Arrival) -> Void)?
  private var loads = 0
  private var departing: WKNavigation?
  private var reported: String?
  private var watching: [NSKeyValueObservation] = []
  private var told = ""
  var eye: Eye?
  private var pictured = 0
  /// The person has their hands in the page: what would open on a screen is asked of them.
  private(set) var isAttended = false
  /// The questions of the page the person has not answered yet.
  private var asks: [Int: (([String: Any])?) -> Void] = [:]
  private var asked = 0
  private var pressed: NSPoint?
  /// Where the pointer of the person is, in the page.
  private var pointer = NSPoint.zero
  private var written = Pasteboard.writes
  private var copying: Task<Void, Never>?
  private var using: Task<Bool, Never>?
  fileprivate var saving: [ObjectIdentifier: String] = [:]

  /// Whether the page is on its way to another that has not come yet.
  var isLeaving: Bool { departing != nil }

  /// `opened`: what the engine gives for a window another page opens; the two pages then know each other.
  init(
    identityName: String, identity: Identity, notices: Notices, opened: WKWebViewConfiguration? = nil
  ) {
    self.identityName = identityName
    self.identity = identity
    self.notices = notices
    isOpened = opened != nil
    let configuration = opened ?? WKWebViewConfiguration()
    configuration.userContentController = WKUserContentController()
    configuration.websiteDataStore = identity.store
    configuration.applicationNameForUserAgent = Engine.name
    configuration.mediaTypesRequiringUserActionForPlayback = .all
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    configuration.preferences.isElementFullscreenEnabled = false
    configuration.preferences.inactiveSchedulingPolicy = .none
    web = WKWebView(frame: NSRect(origin: .zero, size: pageSize), configuration: configuration)
    super.init()
    web.configuration.userContentController.add(Relay(self), contentWorld: Self.world, name: "omne")
    web.uiDelegate = self
    web.navigationDelegate = self
    Engine.silence(web)
    Engine.draw(web, at: Self.fineness)
    // The input method of the person composes where they type, so none of this machine's does it again here.
    web.inputContext?.allowedInputSourceLocales = [NSAllRomanInputSourcesLocaleIdentifier]
    installScripts()
    unseen.contentView = web
    unseen.makeFirstResponder(web)
    let changed: () -> Void = { [weak self] in MainActor.assumeIsolated { self?.tellFace() } }
    watching = [
      web.observe(\.url) { [weak self] _, _ in MainActor.assumeIsolated { self?.urlChanged() } },
      web.observe(\.title) { _, _ in changed() }, web.observe(\.isLoading) { _, _ in changed() },
      web.observe(\.canGoBack) { _, _ in changed() }, web.observe(\.canGoForward) { _, _ in changed() },
    ]
  }

  private func installScripts() {
    let controller = web.configuration.userContentController
    controller.removeAllUserScripts()
    let state: [String: Any] = ["sealed": !isAttended, "sealing": sealing, "seeds": seeds]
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

  /// Where the page is and its title, as it says itself; the view hears of either a moment later.
  func facts() async -> [String: Any] {
    let said = await Engine.within(.milliseconds(300)) { [web] in
      let body = "return [location.href, document.title]"
      return try? await web.callAsyncJavaScript(body, in: nil, contentWorld: Self.world) as? [String]
    }
    let known = said.flatMap { $0 } ?? [web.url?.absoluteString ?? "", web.title ?? ""]
    return ["url": known[0], "title": known[1]]
  }

  func halt() {
    web.stopLoading()
    settle(.unknown)
  }

  func close() {
    settle(.failed)
    withdrawAsks()
    copying?.cancel()
    watch(nil)
    watching = []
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
      guard let known = frames[document] else { throw Refused() }
      frame = known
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
    case "text":
      Input.type(web, fields["text"] as? String ?? "")
      await Engine.inputTaken(web)
    case "key":
      let known = Input.press(web, fields["key"] as? String ?? "")
      if known { await Engine.inputTaken(web) }
      return known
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
    for frame in frames.values where isWeb(frame.request.url) {
      let taken = try? await web.callAsyncJavaScript(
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
    for frame in frames.values {
      if let origin = originOf(frame.request.url) { stage(origin) }
    }
  }

  private func stage(_ origin: String) {
    guard let seed = identity.takeSeed(origin) else { return }
    seeds[origin] = seed
    installScripts()
    for frame in frames.values where originOf(frame.request.url) == origin {
      web.callAsyncJavaScript(
        "globalThis.__omne.fill(seed)", arguments: ["seed": seed], in: frame, in: Self.world)
    }
  }

  // MARK: what the person does and sees

  /// Whoever watches sees what is told here; the driver keeps the last of each for one who comes later.
  private func live(_ news: [String: Any]) { notices.live(target, news) }

  func tellFace(again: Bool = false) {
    let face: [String: Any] = [
      "url": String((web.url?.absoluteString ?? "").prefix(Limits.url)),
      "title": String((web.title ?? "").prefix(Limits.title)), "loading": web.isLoading,
      "back": web.canGoBack, "forward": web.canGoForward, "width": web.bounds.width,
      "height": web.bounds.height,
    ]
    let text = "\(face.sorted { $0.key < $1.key })"
    guard again || text != told else { return }
    told = text
    live(["kind": "face", "face": face])
    eye?.nudge()
  }

  /// `width`: how many pixels wide whoever watches sees the page; nil when nobody does.
  func watch(_ width: Double?, by pictures: Pictures? = nil) {
    guard let width, let pictures else {
      pictured = eye?.number ?? pictured
      eye?.close()
      eye = nil
      return
    }
    tellFace(again: true)
    if let eye {
      if eye.width != width { eye.width = width }
      eye.refresh()
    } else {
      eye = Eye(web, target: target, width: width, pictures: pictures, after: pictured)
    }
  }

  func resize(_ fields: [String: Any]) throws {
    guard let width = fields["width"] as? Double, let height = fields["height"] as? Double,
      width >= 320, height >= 240, width <= 4096, height <= 4096
    else { throw Refused() }
    let size = NSSize(width: width.rounded(), height: height.rounded())
    guard size != web.bounds.size else { return }
    unseen.setContentSize(size)
    web.frame = NSRect(origin: .zero, size: size)
    tellFace()
  }

  func attend(_ attended: Bool) {
    guard attended != isAttended else { return }
    isAttended = attended
    if !attended {
      withdrawAsks()
      if let pressed { release(at: pressed, "left", [], 1) }
      Task { await capture() }
    }
    installScripts()
    for frame in frames.values {
      web.callAsyncJavaScript(
        "globalThis.__omne.seal(sealed)", arguments: ["sealed": !attended], in: frame, in: Self.world)
    }
  }

  /// One batch after another. A press is taken by the page before what follows it, which may be meant for what it chose.
  func use(_ inputs: [[String: Any]]) async throws {
    let before = using
    let batch = Task {
      await before?.value
      do {
        for input in inputs {
          guard isAttended else { return false }
          try use(input)
          if input["act"] as? String == "up" { await Engine.inputTaken(web) }
          eye?.nudge()
        }
        return true
      } catch { return false }
    }
    using = batch
    guard await batch.value else { throw Refused() }
    lookForCopied()
  }

  private func use(_ input: [String: Any]) throws {
    let text = input["text"] as? String ?? ""
    let flags = Key.flags(input["held"] as? [String] ?? [])
    let button = input["button"] as? String ?? "left"
    let clicks = input["clicks"] as? Int ?? 1
    if let fx = input["fx"] as? Double, let fy = input["fy"] as? Double {
      pointer = NSPoint(x: fx * web.bounds.width, y: fy * web.bounds.height)
    }
    switch input["act"] as? String {
    case "move":
      if pressed == nil { return Input.move(web, pointer) }
      pressed = pointer
      if let drag = Input.mouse(.leftMouseDragged, web, pointer, clicks: 1, flags: flags) {
        web.mouseDragged(with: drag)
      }
    case "down":
      Input.move(web, pointer)
      let type: NSEvent.EventType = button == "right" ? .rightMouseDown : .leftMouseDown
      guard let down = Input.mouse(type, web, pointer, clicks: clicks, flags: flags) else { return }
      if button == "right" { return web.rightMouseDown(with: down) }
      pressed = pointer
      web.mouseDown(with: down)
    case "up": release(at: pointer, button, flags, clicks)
    case "wheel":
      let delta = NSPoint(x: input["dx"] as? Double ?? 0, y: input["dy"] as? Double ?? 0)
      Input.scroll(web, pointer, by: delta, flags: flags)
    case "key": _ = Input.press(web, input["key"] as? String ?? "")
    case "text": Input.type(web, text)
    case "compose": Input.compose(web, text)
    case "paste":
      Input.paste(web, text)
      written = Pasteboard.writes
    case "visit":
      guard let url = URL(string: input["url"] as? String ?? "") else { throw Refused() }
      web.load(URLRequest(url: url))
    case "back": web.goBack()
    case "forward": web.goForward()
    case "reload": web.reload()
    case "stop": web.stopLoading()
    default: throw Refused()
    }
  }

  private func release(at point: NSPoint, _ button: String, _ flags: NSEvent.ModifierFlags, _ clicks: Int) {
    let right = button == "right"
    guard right || pressed != nil else { return }
    let type: NSEvent.EventType = right ? .rightMouseUp : .leftMouseUp
    guard let up = Input.mouse(type, web, point, clicks: clicks, flags: flags, pressed: false) else {
      return
    }
    if right { return web.rightMouseUp(with: up) }
    pressed = nil
    web.mouseUp(with: up)
  }

  /// A page copies by itself or on a key, and later than the input it answers.
  private func lookForCopied() {
    copying?.cancel()
    copying = Task { [weak self] in
      for _ in 0..<60 {
        try? await Task.sleep(for: .milliseconds(25))
        guard let self, !Task.isCancelled else { return }
        let writes = Pasteboard.writes
        guard writes != self.written, let text = Pasteboard.text, !text.isEmpty else { continue }
        self.written = writes
        self.live(["kind": "copied", "text": String(text.prefix(Limits.copied))])
      }
    }
  }

  // MARK: what the page asks of the person

  private func ask(_ question: [String: Any], _ answered: @escaping ([String: Any]?) -> Void) {
    guard isAttended else { return answered(nil) }
    asked += 1
    asks[asked] = answered
    live(["kind": "asked", "ask": asked, "question": question])
  }

  private func ask(_ question: [String: Any]) async -> [String: Any]? {
    await withCheckedContinuation { waiting in ask(question) { waiting.resume(returning: $0) } }
  }

  func answer(_ ask: Int, _ answer: [String: Any]?) {
    guard let answered = asks.removeValue(forKey: ask) else { return }
    answered(answer)
    live(["kind": "settled", "ask": ask])
    eye?.nudge()
  }

  private func withdrawAsks() {
    for ask in asks.keys { answer(ask, nil) }
  }

  /// What the script beside a page saw: a place in a frame is told in the page around it, by where the pointer is in both.
  private func besidePage(_ kind: String, _ fields: [String: Any], _ frame: WKFrameInfo) {
    guard isAttended || kind == "cursor" else { return }
    var told = fields
    if let place = fields["place"] as? [String: Double], let at = fields["at"] as? [String: Double] {
      var shift = NSPoint.zero
      if !frame.isMainFrame { shift = NSPoint(x: pointer.x - (at["x"] ?? 0), y: pointer.y - (at["y"] ?? 0)) }
      told["place"] = [
        "x": (place["x"] ?? 0) + shift.x, "y": (place["y"] ?? 0) + shift.y,
        "width": place["width"] ?? 0, "height": place["height"] ?? 0,
      ]
    }
    told["at"] = nil
    guard kind == "ask" else { return live(told) }
    told["kind"] = fields["what"]
    told["what"] = nil
    ask(told) { [weak self] answer in
      self?.web.callAsyncJavaScript(
        "globalThis.__omne.answered(answer)", arguments: ["answer": answer ?? NSNull()], in: frame,
        in: Self.world)
    }
  }

  // MARK: what a page tells

  private func tell(_ happened: [String: Any]) { notices.page(target, happened) }

  func tellRefused(_ kind: String, _ url: URL?) {
    tell(["kind": kind, "url": String((url?.absoluteString ?? "").prefix(Limits.url))])
  }

  private func urlChanged() {
    if !web.isLoading { reportURL() }
    tellFace()
  }

  private func reportURL() {
    guard let url = web.url?.absoluteString, url != reported else { return }
    reported = url
    tell(["kind": "navigated", "url": String(url.prefix(Limits.url))])
  }

  fileprivate func heard(_ message: WKScriptMessage) {
    guard let fields = message.body as? [String: Any], let kind = fields["kind"] as? String else {
      return
    }
    let main = message.frameInfo.isMainFrame
    if kind == "hello" || kind == "ready" || kind == "active" { identity.touched() }
    switch kind {
    case "hello":
      if main { frames = [:] }
      if let document = fields["document"] as? String { frames[document] = message.frameInfo }
    case "bye":
      if let document = fields["document"] as? String { frames[document] = nil }
    case "ready": if main { settle(.arrived) }
    case "storage":
      if let text = fields["items"] as? String { recordStorage(text, message.frameInfo) }
    case "copy-refused", "chooser-refused": tell(["kind": kind])
    case "permission-refused":
      tell(["kind": kind, "permission": String((fields["permission"] as? String ?? "").prefix(64))])
    case "cursor", "caret", "ask": besidePage(kind, fields, message.frameInfo)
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
    if isAttended { return .download }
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
    departing = navigation
    withdrawAsks()
  }

  private func departed(_ navigation: WKNavigation!) {
    if departing === navigation { departing = nil }
  }

  func webView(_ view: WKWebView, didCommit navigation: WKNavigation!) {
    departed(navigation)
    reportURL()
  }

  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    identity.touched()
    settle(.arrived)
  }

  func webView(
    _ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
  ) {
    departed(navigation)
    guard (error as NSError).code != NSURLErrorCancelled else { return }
    settle(.failed)
    live(["kind": "failed", "why": error.localizedDescription])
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
    let name = String(suggestedFilename.prefix(Limits.name))
    let answer = await ask([
      "kind": "download", "name": name, "bytes": max(0, response.expectedContentLength),
      "url": String((response.url?.absoluteString ?? "").prefix(Limits.url)),
    ])
    guard let path = answer?["path"] as? String else { return nil }
    saving[ObjectIdentifier(download)] = path
    return URL(fileURLWithPath: path)
  }

  func downloadDidFinish(_ download: WKDownload) { tellSaved(download, true) }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    tellSaved(download, false)
  }

  private func tellSaved(_ download: WKDownload, _ whole: Bool) {
    guard let path = saving.removeValue(forKey: ObjectIdentifier(download)) else { return }
    live(["kind": "saved", "path": path, "whole": whole])
  }
}

extension Tab: WKUIDelegate {
  func webView(
    _ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    let url = action.request.url
    guard
      isAttended, isWeb(url) || url == nil || url?.scheme == "about" || url?.absoluteString == "",
      let tab = notices.opened(self, configuration)
    else {
      tellRefused("window-refused", url)
      return nil
    }
    return tab.web
  }

  /// A page closes only what a page opened.
  func webViewDidClose(_ view: WKWebView) { if isOpened { live(["kind": "closed"]) } }

  /// While the person does not have the page nobody is asked, and the agent is told.
  private func asking(_ kind: String, _ message: String, _ given: String = "") async -> [String: Any]? {
    guard isAttended else {
      dialog(message)
      return nil
    }
    return await ask([
      "kind": kind, "message": String(message.prefix(Limits.message)),
      "given": String(given.prefix(Limits.message)),
    ])
  }

  private func dialog(_ message: String) {
    tell(["kind": "dialog-closed", "message": String(message.prefix(Limits.message))])
  }

  func webView(
    _ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo
  ) async { _ = await asking("alert", message) }

  func webView(
    _ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo
  ) async -> Bool {
    await asking("confirm", message) != nil
  }

  /// A page that would keep what is half filled in: the agent leaves, the person is asked.
  @objc(_webView:runBeforeUnloadConfirmPanelWithMessage:initiatedByFrame:completionHandler:)
  func leave(
    _ view: WKWebView, _ message: String, _ frame: WKFrameInfo, _ leaves: @escaping (Bool) -> Void
  ) {
    guard isAttended else { return leaves(true) }
    ask(["kind": "leave"]) { leaves($0 != nil) }
  }

  func webView(
    _ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
    initiatedByFrame frame: WKFrameInfo
  ) async -> String? {
    let answer = await asking("prompt", prompt, defaultText ?? "")
    return answer.map { $0["text"] as? String ?? "" }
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
    guard isAttended else {
      tell(["kind": "chooser-refused"])
      return nil
    }
    let answer = await ask([
      "kind": "files", "several": parameters.allowsMultipleSelection,
      "directories": parameters.allowsDirectories,
    ])
    return (answer?["paths"] as? [String])?.map { URL(fileURLWithPath: $0) }
  }
}
