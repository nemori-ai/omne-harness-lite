import AppKit
import UniformTypeIdentifiers

/// Told one way wherever it comes from: the system leaves out the first part of some places, and spells letters two ways.
func plainPath(_ path: String) -> String {
  let short = ["/private/tmp/", "/private/var/", "/private/etc/"].contains { path.hasPrefix($0) }
  return String(path.dropFirst(short ? 8 : 0)).precomposedStringWithCanonicalMapping
}

struct FileFacts {
  let url: URL
  let id: String
  let types: [String]
  let opener: AppFacts?

  /// By its place as it is once every link and alias is followed. What is in it is not read.
  init?(_ path: String, _ apps: AppBook) {
    guard path.hasPrefix("/") else { return nil }
    let linked = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    let quietly: URL.BookmarkResolutionOptions = [.withoutUI, .withoutMounting]
    url = ((try? URL(resolvingAliasFileAt: linked, options: quietly)) ?? linked).resolvingSymlinksInPath()
    guard let id = identity(of: url) else { return nil }
    self.id = id
    let type = (try? url.resourceValues(forKeys: [.contentTypeKey]))?.contentType
    types = type.map { [$0.identifier] + $0.supertypes.map(\.identifier) } ?? []
    opener = NSWorkspace.shared.urlForApplication(toOpen: url).flatMap(apps.facts(at:))
  }

  var told: [String: Any] {
    ["path": plainPath(url.path), "id": id, "types": types, "opener": opener?.told as Any? ?? NSNull()]
  }
}

/// Another once it was replaced or written since.
func identity(of url: URL) -> String? {
  var info = stat()
  guard stat(url.path, &info) == 0 else { return nil }
  return "\(info.st_dev):\(info.st_ino):\(info.st_mtimespec.tv_sec).\(info.st_mtimespec.tv_nsec):\(info.st_size)"
}

struct FileToOpen {
  let url: URL
  let id: String
}
