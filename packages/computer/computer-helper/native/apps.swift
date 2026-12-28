import AppKit
import Security

/// What an application says of itself in its own bundle, and who signed it. Nothing here knows an application by name,
/// but for the parts of the system that have to be known for what they are.
struct AppFacts {
  let key: String
  let bundle: String
  let name: String
  let version: String
  let category: String?
  let opensWebAddresses: Bool
  let runsScripts: Bool
  let givesPasswords: Bool
  let part: String?
  let ours: Bool
  let path: URL

  var told: [String: Any] {
    [
      "key": key, "name": name, "version": version, "system": systemBuild, "category": category ?? NSNull(), "opensWebAddresses": opensWebAddresses,
      "runsScripts": runsScripts, "givesPasswords": givesPasswords, "part": part ?? NSNull(), "ours": ours,
    ]
  }
}

private let systemParts = [
  "com.apple.systempreferences": "settings",
  "com.apple.shortcuts": "automation",
  "com.apple.Automator": "automation",
  "com.apple.Passwords": "secrets",
  "com.apple.keychainaccess": "secrets",
  "com.apple.AutoFillPanelService": "secrets",
  "com.apple.security.Keychain-Circle-Notification": "authorization",
  "com.apple.LocalAuthenticationRemoteService": "authorization",
  "com.apple.SecurityAgent": "authorization",
  "com.apple.LocalAuthentication.UIAgent": "authorization",
  "com.apple.UserNotificationCenter": "authorization",
  "com.apple.loginwindow": "authorization",
]
/// Types of file whose opening is their running.
private let runnable: Set = [
  "public.unix-executable", "public.shell-script", "com.apple.terminal.shell-script",
  "com.apple.applescript.script", "com.apple.applescript.text",
]
private let runnableEndings: Set = ["scpt", "scptd", "command", "tool"]
/// Shown by whoever edits them; whoever takes them otherwise runs them.
private let sourceEndings: Set = ["py", "pyw", "rb", "pl", "php", "sh", "zsh", "bash"]
/// Whether opening some kind of file in it is running that file, by what it says of itself.
private func runsScripts(_ types: [[String: Any]]) -> Bool {
  types.contains { type in
    let endings = Set((type["CFBundleTypeExtensions"] as? [String] ?? []).map { $0.lowercased() })
    let edits = type["CFBundleTypeRole"] as? String == "Editor"
    return (type["LSItemContentTypes"] as? [String] ?? []).contains { runnable.contains($0) }
      || !endings.isDisjoint(with: runnableEndings) || !edits && !endings.isDisjoint(with: sourceEndings)
  }
}
private let systemBuild = ProcessInfo.processInfo.operatingSystemVersionString
private let ourPrefix = "ai.nemori."

/// As the system shows it, but read from its own files: asked for a name, the system first enters an application that is new
/// to it in its books, and has been seen never to answer.
func nameShown(_ url: URL, _ info: [String: Any]) -> String {
  let file = url.deletingPathExtension().lastPathComponent
  let shown = "CFBundleDisplayName"
  guard (info[shown] ?? info["CFBundleName"]) as? String == file else { return file }
  let hasShown = info[shown] is String || info["LSHasLocalizedDisplayName"] as? Bool == true
  let keys = ((hasShown ? [shown] : []) + ["CFBundleName"]).flatMap { ["\($0)-macos", $0] }
  let resources = url.appendingPathComponent("Contents/Resources")
  let table = NSDictionary(contentsOf: resources.appendingPathComponent("InfoPlist.loctable")) as? [String: Any] ?? [:]
  let folders = ((try? FileManager.default.contentsOfDirectory(atPath: resources.path)) ?? []).filter { $0.hasSuffix(".lproj") }
  let languages = Set(table.keys).union(folders.map { String($0.dropLast(".lproj".count)) })
  return Bundle.preferredLocalizations(from: languages.sorted(), forPreferences: Bundle.main.preferredLocalizations).lazy.flatMap { language in
    let words = table[language] as? NSDictionary ?? NSDictionary(contentsOf: resources.appendingPathComponent("\(language).lproj/InfoPlist.strings"))
    return keys.compactMap { words?[$0] as? String }
  }.first { !$0.isEmpty } ?? file
}

final class AppBook: @unchecked Sendable {
  private var known: [String: (changed: Date, facts: AppFacts)] = [:]
  private let lock = NSLock()

  func facts(at place: URL) -> AppFacts? {
    let url = place.resolvingSymlinksInPath()
    let plist = url.appendingPathComponent("Contents/Info.plist")
    let changed = (try? FileManager.default.attributesOfItem(atPath: plist.path)[.modificationDate]) as? Date
    guard let changed else { return nil }
    if let kept = lock.withLock({ known[url.path] }), kept.changed == changed { return kept.facts }
    guard let read = Self.read(url, plist) else { return nil }
    lock.withLock { known[url.path] = (changed, read) }
    return read
  }

  private static func read(_ url: URL, _ plist: URL) -> AppFacts? {
    guard let data = try? Data(contentsOf: plist),
      let info = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
      let bundle = info["CFBundleIdentifier"] as? String
    else { return nil }
    let team = signer(url)
    let fromSystem = url.path.hasPrefix("/System/")
    let schemes = (info["CFBundleURLTypes"] as? [[String: Any]] ?? [])
      .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }.map { $0.lowercased() }
    return AppFacts(
      key: team.map { "\(bundle)@\($0)" } ?? (fromSystem ? bundle : "\(bundle)@\(url.path)"), bundle: bundle,
      name: nameShown(url, info),
      version: ["CFBundleShortVersionString", "CFBundleVersion"].compactMap { info[$0] as? String }.joined(separator: " "),
      category: info["LSApplicationCategoryType"] as? String,
      opensWebAddresses: schemes.contains("http") || schemes.contains("https"),
      runsScripts: runsScripts(info["CFBundleDocumentTypes"] as? [[String: Any]] ?? []), givesPasswords: offersCredentials(url),
      part: fromSystem ? systemParts[bundle] : nil, ours: bundle.hasPrefix(ourPrefix), path: url)
  }

  private static func signer(_ url: URL) -> String? {
    var code: SecStaticCode?
    var info: CFDictionary?
    guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code,
      SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
    else { return nil }
    return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
  }

  private static func offersCredentials(_ url: URL) -> Bool {
    ["PlugIns", "Extensions"].contains { directory in
      let place = url.appendingPathComponent("Contents/\(directory)")
      let inside = (try? FileManager.default.contentsOfDirectory(at: place, includingPropertiesForKeys: nil)) ?? []
      return inside.contains { one in
        guard let info = NSDictionary(contentsOf: one.appendingPathComponent("Contents/Info.plist")) else { return false }
        let old = (info["NSExtension"] as? [String: Any])?["NSExtensionPointIdentifier"] as? String
        let new = (info["EXAppExtensionAttributes"] as? [String: Any])?["EXExtensionPointIdentifier"] as? String
        return (old ?? new ?? "").contains("credential-provider")
      }
    }
  }

  /// In the order asked for. Who signed an application is read from the disk, one wait each, so they are read together.
  private func facts(of urls: [URL]) -> [AppFacts?] {
    let read = UnsafeMutableBufferPointer<AppFacts?>.allocate(capacity: urls.count)
    read.initialize(repeating: nil)
    defer { read.deinitialize().deallocate() }
    nonisolated(unsafe) let places = read
    DispatchQueue.concurrentPerform(iterations: urls.count) { places[$0] = facts(at: urls[$0]) }
    return Array(read)
  }

  /// Every application in the usual places, and every one that runs and shows itself.
  func all() -> [(facts: AppFacts, run: Run?)] {
    let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited && $0.bundleURL != nil }
    let installed = Self.installed()
    let read = facts(of: installed + running.map { $0.bundleURL! })
    var found: [String: (facts: AppFacts, run: Run?)] = [:]
    for facts in read.prefix(installed.count) { if let facts { found[facts.key] = (facts, nil) } }
    for (app, facts) in zip(running, read.dropFirst(installed.count)) {
      guard let facts, let run = Run(app) else { continue }
      if app.activationPolicy == .regular || found[facts.key] != nil { found[facts.key] = (facts, run) }
    }
    return found.values.sorted { $0.facts.name.localizedCompare($1.facts.name) == .orderedAscending }
  }

  func facts(of run: Run) -> AppFacts? {
    NSRunningApplication(processIdentifier: run.pid)?.bundleURL.flatMap(facts(at:))
  }
  func facts(key: String) -> AppFacts? { all().first { $0.facts.key == key }?.facts }

  private static func installed() -> [URL] {
    let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications").path
    let roots = [
      "/Applications", "/System/Applications", "/System/Applications/Utilities", "/System/Cryptexes/App/System/Applications", home,
    ]
    return (roots + (trial ? ["/tmp/omne-trial-apps"] : [])).flatMap { root in
      let inside = (try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: root), includingPropertiesForKeys: nil)) ?? []
      let nested = inside.filter { $0.pathExtension == "" && $0.hasDirectoryPath && root == "/Applications" }.flatMap {
        (try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)) ?? []
      }
      return (inside + nested).filter { $0.pathExtension == "app" }
    }
  }
}

/// One run of an application: its process, and when that process began, so that a number given out again is another run.
struct Run {
  let pid: pid_t
  let name: String

  init?(_ app: NSRunningApplication) {
    pid = app.processIdentifier
    guard pid > 0, let began = beginning(of: pid) else { return nil }
    name = "\(pid)-\(began)"
  }
  init?(name: String) {
    let parts = name.split(separator: "-")
    guard parts.count == 2, let pid = pid_t(parts[0]), let began = beginning(of: pid), "\(began)" == parts[1] else {
      return nil
    }
    self.pid = pid
    self.name = name
  }
}

/// Asked of the system itself: what keeps the list of applications says for some moments that it knows none, while another
/// comes to the front.
func isRunning(_ pid: pid_t) -> Bool { beginning(of: pid) != nil }
private func beginning(of pid: pid_t) -> UInt64? { inKernel(pid).map { $0.pbi_start_tvsec * 1_000_000 + $0.pbi_start_tvusec } }
private func inKernel(_ pid: pid_t) -> proc_bsdinfo? {
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? info : nil
}
/// Seconds since it began. The workspace knows this only of those that were begun by way of it.
func age(of pid: pid_t) -> Double? {
  beginning(of: pid).map { max(0, Date().timeIntervalSince1970 - Double($0) / 1_000_000) }
}

/// Those that a program began itself. Among them are ones that show windows, as what a drawing program saves a picture with.
func begun(by pid: pid_t) -> [pid_t] {
  var all = [pid_t](repeating: 0, count: 256)
  let count = proc_listchildpids(pid, &all, Int32(MemoryLayout<pid_t>.size * all.count))
  return count > 0 ? all.prefix(Int(count)).filter { $0 > 0 } : []
}

private let numberFor: (@convention(c) (CFAllocator?, pid_t) -> Unmanaged<CFTypeRef>?)? = skyLight("_LSASNCreateWithPid")
private let itemOf: (@convention(c) (Int32, CFTypeRef, CFString) -> Unmanaged<CFTypeRef>?)? = skyLight("_LSCopyApplicationInformationItem")
/// Who began it, the nearest first, and who began those; empty where the system does not say.
func beginners(of pid: pid_t) -> [pid_t] {
  func item(_ of: CFTypeRef?, _ name: String) -> CFTypeRef? { of.flatMap { itemOf?(-2, $0, name as CFString)?.takeRetainedValue() } }
  if let asked = item(numberFor?(nil, pid)?.takeRetainedValue(), "LSParentASN"), let one = item(asked, "pid") as? pid_t { return [one] }
  var (all, at) = ([pid_t](), pid)
  while all.count < 16, let above = inKernel(at).map({ pid_t($0.pbi_ppid) }), above > 1 { (all, at) = (all + [above], above) }
  return all
}
