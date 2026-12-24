import AppKit
import WebKit

/// What this host needs of the system's engine beyond its public interface; checked before anything opens.
enum Engine {
  private static let mute = Selector(("_setPageMuted:"))
  private static let hover = Selector(("_simulateMouseMove:"))

  private static let tracking = Selector(("_setResourceLoadStatisticsEnabled:"))
  private static let accept = Selector(("_setCookieAcceptPolicy:completionHandler:"))
  private static let scale = Selector(("_setOverrideDeviceScaleFactor:"))
  private static let taken = Selector(("_doAfterProcessingAllPendingMouseEvents:"))

  static let complete =
    WKWebView.instancesRespond(to: mute) && WKWebView.instancesRespond(to: hover)
    && WKWebView.instancesRespond(to: taken) && WKWebView.instancesRespond(to: scale)
    && WKWebsiteDataStore.instancesRespond(to: tracking)
    && WKHTTPCookieStore.instancesRespond(to: accept)

  /// A sign-in one site shows inside another needs its own cookies there, which the engine withholds by default.
  static func allowEmbeddedSignIn(_ store: WKWebsiteDataStore) {
    typealias Call = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(store.method(for: tracking), to: Call.self)(store, tracking, false)
    typealias Accept = @convention(c) (AnyObject, Selector, UInt, @escaping @convention(block) () -> Void) -> Void
    let cookies = store.httpCookieStore
    unsafeBitCast(cookies.method(for: accept), to: Accept.self)(
      cookies, accept, HTTPCookie.AcceptPolicy.always.rawValue) {}
  }

  static func silence(_ web: WKWebView) {
    typealias Call = @convention(c) (AnyObject, Selector, UInt) -> Void
    unsafeBitCast(web.method(for: mute), to: Call.self)(web, mute, 1)
  }

  /// A window nobody sees is on no screen, so a page is told how fine it is drawn.
  static func draw(_ web: WKWebView, at factor: CGFloat) {
    typealias Call = @convention(c) (AnyObject, Selector, CGFloat) -> Void
    unsafeBitCast(web.method(for: scale), to: Call.self)(web, scale, factor)
  }

  static func move(_ web: WKWebView, _ event: NSEvent) {
    web.perform(hover, with: event)
  }

  /// Returns once the page has taken all input given to its view, or a moment passed: a page that asks something on an
  /// input has not taken it before it is answered.
  @MainActor static func inputTaken(_ web: WKWebView) async {
    _ = await within(.milliseconds(150)) {
      await pressesTaken(web)
      _ = try? await web.callAsyncJavaScript("return 0", in: nil, contentWorld: Tab.world)
    }
  }

  /// What `work` gives, or nil once `limit` passed: a page that waits for an answer answers nothing itself.
  @MainActor static func within<T>(_ limit: Duration, _ work: @escaping @MainActor () async -> T) async -> T? {
    await withCheckedContinuation { continuation in
      var waiting: CheckedContinuation<T?, Never>? = continuation
      let settle: @MainActor (T?) -> Void = { value in
        waiting?.resume(returning: value)
        waiting = nil
      }
      Task { settle(await work()) }
      Task {
        try? await Task.sleep(for: limit)
        settle(nil)
      }
    }
  }

  /// Returns once the page has taken every press of the mouse given to its view.
  @MainActor static func pressesTaken(_ web: WKWebView) async {
    typealias Call = @convention(c) (AnyObject, Selector, @escaping @convention(block) () -> Void) -> Void
    await withCheckedContinuation { continuation in
      unsafeBitCast(web.method(for: taken), to: Call.self)(web, taken) { continuation.resume() }
    }
  }

  /// The engine is the system's WebKit, so it names itself as the Safari of this system does.
  static let name: String = {
    let safari = Bundle(path: "/Applications/Safari.app")?
      .infoDictionary?["CFBundleShortVersionString"] as? String
    let system = ProcessInfo.processInfo.operatingSystemVersion
    return "Version/\(safari ?? "\(system.majorVersion).\(system.minorVersion)") Safari/605.1.15"
  }()
}

/// A window that is never put on the screen, while the page in it draws and takes input as in front.
final class UnseenWindow: NSWindow {
  init(size: NSSize) {
    super.init(
      contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered,
      defer: false)
    isReleasedWhenClosed = false
  }
  override var isVisible: Bool { true }
  override var isKeyWindow: Bool { true }
  override var isMainWindow: Bool { true }
  override var canBecomeKey: Bool { true }
  override var occlusionState: NSWindow.OcclusionState { .visible }
}
