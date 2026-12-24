import Carbon
import Foundation

@main struct Asked {
  static func main() throws {
    let all = TISCreateInputSourceList(nil, true).takeRetainedValue() as! [TISInputSource]
    var told: [String: [String: Any]] = [:]
    for source in all {
      guard let raw = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { continue }
      let name = Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue() as String
      guard ["US", "French", "DVORAK-QWERTYCMD"].contains(where: { name == "com.apple.keylayout.\($0)" }) else { continue }
      let signs = Signs(source)
      told[name] = Dictionary(uniqueKeysWithValues: ["a", "q", "1", "[", "é"].map { sign in
        (sign, signs?.code(of: Character(sign), withCommand: true).map { Int($0) } as Any? ?? NSNull())
      })
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: told))
  }
}
