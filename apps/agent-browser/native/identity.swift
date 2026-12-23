import Foundation
import Network
import WebKit

enum Limits {
  static let url = 2048
  static let message = 500
  static let title = 500
  static let name = 200
  static let copied = 1_000_000
  static let cookies = 3300
  static let cookieText = 4096
  static let cookieAttribute = 1024
  static let origins = 64
  static let storageText = 65536
  static let storageKeys = 1024
}

func isWeb(_ url: URL?) -> Bool { url?.scheme == "http" || url?.scheme == "https" }

func originOf(_ url: URL?) -> String? {
  guard let url, isWeb(url), let scheme = url.scheme, let host = url.host(percentEncoded: true) else {
    return nil
  }
  let standard = (scheme == "https" ? 443 : 80)
  let port = url.port.flatMap { $0 == standard ? nil : ":\($0)" } ?? ""
  return "\(scheme)://\(host.contains(":") ? "[\(host)]" : host)\(port)"
}

/// The sign-in state of one scope. It lives in memory only; what outlives the process is exported to its keeper.
///
/// The engine stops telling of cookie changes for good once a store in memory has been read whole, which is what
/// exporting does. So nothing listens to the engine: a page that did something has the store read and compared.
@MainActor final class Identity {
  private static let pause = Duration.milliseconds(500)
  let store = WKWebsiteDataStore.nonPersistent()
  let masterKey = Data((0..<16).map { _ in UInt8.random(in: .min ... .max) })
  private let cookiesChanged: () -> Void
  private let storageChanged: () -> Void
  private(set) var kept: [String: [String: String]] = [:]
  private var seeds: [String: [String: String]] = [:]
  private var known: Set<HTTPCookie> = []
  private var look: (running: Bool, again: Bool) = (false, false)

  init(cookiesChanged: @escaping () -> Void, storageChanged: @escaping () -> Void) {
    self.cookiesChanged = cookiesChanged
    self.storageChanged = storageChanged
    Engine.allowEmbeddedSignIn(store)
  }

  /// A page of this identity did something that can have changed a cookie. Looks at once, then at most once a pause.
  func touched() {
    if look.running {
      look.again = true
      return
    }
    look = (true, false)
    Task {
      let now = Set(await store.httpCookieStore.allCookies())
      if now != known {
        known = now
        cookiesChanged()
      }
      try? await Task.sleep(for: Self.pause)
      let again = look.again
      look = (false, false)
      if again { touched() }
    }
  }

  func record(_ origin: String, _ items: [String: String]) {
    let size = items.reduce(0) { $0 + $1.key.utf16.count + $1.value.utf16.count }
    guard
      origin.utf16.count <= Limits.url, items.count <= Limits.storageKeys,
      size <= Limits.storageText, kept[origin] != nil || kept.count < Limits.origins,
      kept[origin] != items, !(items.isEmpty && kept[origin] == nil)
    else { return }
    kept[origin] = items
    storageChanged()
  }

  func seed(_ origins: [String: [String: String]]) {
    kept.merge(origins) { _, new in new }
    seeds.merge(origins) { _, new in new }
  }

  /// What a page of this origin has still to be given; asked for once, before its first script runs.
  func takeSeed(_ origin: String) -> [String: String]? { seeds.removeValue(forKey: origin) }

  func exportCookies() async -> [[String: Any]] {
    let all = await store.httpCookieStore.allCookies()
    return all.prefix(Limits.cookies).compactMap(Self.exported)
  }

  func importCookies(_ cookies: [[String: Any]]) async {
    for cookie in cookies.compactMap(Self.imported) { await store.httpCookieStore.setCookie(cookie) }
    known = Set(await store.httpCookieStore.allCookies())
  }

  private static func exported(_ cookie: HTTPCookie) -> [String: Any]? {
    guard
      cookie.name.utf16.count + cookie.value.utf16.count <= Limits.cookieText,
      cookie.domain.utf16.count <= Limits.cookieAttribute,
      cookie.path.utf16.count <= Limits.cookieAttribute
    else { return nil }
    let site: String =
      switch cookie.sameSitePolicy {
      case .some(.sameSiteLax): "lax"
      case .some(.sameSiteStrict): "strict"
      default: "unspecified"
      }
    return [
      "name": cookie.name, "value": cookie.value, "domain": cookie.domain,
      "hostOnly": !cookie.domain.hasPrefix("."), "path": cookie.path, "secure": cookie.isSecure,
      "httpOnly": cookie.isHTTPOnly, "sameSite": site,
      "expires": cookie.expiresDate.map { max(0, $0.timeIntervalSince1970) as Any } ?? NSNull(),
    ]
  }

  private static func imported(_ fields: [String: Any]) -> HTTPCookie? {
    guard
      let name = fields["name"] as? String, let value = fields["value"] as? String,
      let domain = fields["domain"] as? String, let path = fields["path"] as? String
    else { return nil }
    let bare = domain.hasPrefix(".") ? String(domain.dropFirst()) : domain
    var properties: [HTTPCookiePropertyKey: Any] = [
      .name: name, .value: value, .path: path,
      .domain: fields["hostOnly"] as? Bool == true ? bare : ".\(bare)",
    ]
    if fields["secure"] as? Bool == true { properties[.secure] = "TRUE" }
    if fields["httpOnly"] as? Bool == true { properties[HTTPCookiePropertyKey("HttpOnly")] = "TRUE" }
    if let site = fields["sameSite"] as? String, site == "lax" || site == "strict" {
      properties[.sameSitePolicy] = site
    }
    if let expires = fields["expires"] as? Double {
      properties[.expires] = Date(timeIntervalSince1970: expires)
    }
    return HTTPCookie(properties: properties)
  }
}

/// The upstream proxy the starter gave, as the engine takes it: one for every address. Rules that send different
/// kinds of address different ways, or a kind of proxy the engine does not have, cannot be carried out: nil.
func proxies(_ fields: [String: Any]) -> [ProxyConfiguration]? {
  let targets = Set(
    (fields["rules"] as? String ?? "").split(separator: ";").map { rule in
      let target = String(rule.split(separator: "=", maxSplits: 1).last ?? rule)
      return target.contains("://") ? target : "http://\(target)"
    })
  guard
    targets.count == 1, let target = targets.first, let url = URL(string: target),
    let host = url.host, let scheme = url.scheme,
    let usual = ["http": 80, "https": 443, "socks": 1080, "socks5": 1080][scheme],
    let port = NWEndpoint.Port(rawValue: UInt16(clamping: url.port ?? usual))
  else { return nil }
  let endpoint = NWEndpoint.hostPort(host: NWEndpoint.Host(host), port: port)
  var proxy =
    switch scheme {
    case "http": ProxyConfiguration(httpCONNECTProxy: endpoint)
    case "https": ProxyConfiguration(httpCONNECTProxy: endpoint, tlsOptions: .init())
    default: ProxyConfiguration(socksv5Proxy: endpoint)
    }
  if let username = fields["username"] as? String {
    proxy.applyCredential(username: username, password: fields["password"] as? String ?? "")
  }
  proxy.excludedDomains = (fields["bypass"] as? String ?? "")
    .split(whereSeparator: { ",; ".contains($0) })
    .map { $0.hasPrefix("*.") ? String($0.dropFirst(2)) : String($0) }
  proxy.allowFailover = false
  return [proxy]
}
