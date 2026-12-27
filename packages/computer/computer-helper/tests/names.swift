import Foundation

@main struct Asked {
  static func main() throws {
    let files = FileManager.default
    func info(_ url: URL) -> [String: Any] { NSDictionary(contentsOf: url.appendingPathComponent("Contents/Info.plist")) as? [String: Any] ?? [:] }
    let places = ["/System/Applications", "/System/Applications/Utilities", "/System/Library/CoreServices"].map { URL(fileURLWithPath: $0) }
    let there = try places.flatMap { try files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil) }
      // The system has other names for some in some countries.
      .filter { $0.pathExtension == "app" && !info($0).isEmpty && !info($0).keys.contains { $0.hasPrefix("CFBundleDisplayName#") } }
    let other = there.filter { nameShown($0, info($0)) != files.displayName(atPath: $0.path).replacingOccurrences(of: ".app", with: "") }
    print("as the system has them:", there.count > 40 && other.isEmpty ? "true" : other.map(\.lastPathComponent).joined(separator: " "))

    let place = files.temporaryDirectory.appendingPathComponent("names-\(ProcessInfo.processInfo.processIdentifier)")
    defer { try? files.removeItem(at: place) }
    func made(_ file: String, _ info: [String: Any], _ words: [String: String]?) throws -> String {
      let app = place.appendingPathComponent("\(file).app")
      let resources = app.appendingPathComponent("Contents/Resources/en.lproj")
      try files.createDirectory(at: resources, withIntermediateDirectories: true)
      try (words as NSDictionary?)?.write(to: resources.appendingPathComponent("InfoPlist.strings"))
      return nameShown(app, info)
    }
    print("in the words of its own:", try made("Plan", ["CFBundleName": "Plan"], ["CFBundleName": "Planner"]))
    print("renamed by the person:", try made("Mine", ["CFBundleName": "Plan"], ["CFBundleName": "Planner"]))
    print("without words:", try made("Bare", ["CFBundleName": "Bare"], nil))
    print("with an empty one:", try made("Empty", ["CFBundleName": "Empty"], ["CFBundleName": ""]))
    print("that says nothing:", try made("Mute", [:], ["CFBundleName": "Planner"]))
  }
}
