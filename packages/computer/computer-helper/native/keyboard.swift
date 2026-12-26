// The keys by what is written on them, in the layout the person has now.
import AppKit
import Carbon

private let named: [String: CGKeyCode] = [
  "return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "forward-delete": 117, "home": 115, "end": 119,
  "page-up": 116, "page-down": 121, "left": 123, "right": 124, "down": 125, "up": 126, "f1": 122, "f2": 120, "f3": 99,
  "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
]
/// Which key has each sign, in one layout: with a command held some layouts have other signs than without.
struct Signs {
  private let plain: [Character: CGKeyCode]
  private let withCommand: [Character: CGKeyCode]

  init?(_ source: TISInputSource) {
    guard let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    let (shift, command) = (UInt32(shiftKey >> 8), UInt32(cmdKey >> 8))
    // A sign that needs the shift key is on the key all the same: with a command it is pressed without.
    (plain, withCommand) = (Self.read(data, [0, shift]), Self.read(data, [command, command | shift, 0, shift]))
  }
  func code(of sign: Character, withCommand held: Bool) -> CGKeyCode? { (held ? withCommand : plain)[sign] }

  private static func read(_ layout: Data, _ states: [UInt32]) -> [Character: CGKeyCode] {
    var found: [Character: CGKeyCode] = [:]
    for held in states {
      for code in CGKeyCode(0)..<51 {
        guard let sign = sign(layout, code, held) else { continue }
        found[sign] = found[sign] ?? code
      }
    }
    return found
  }
  private static func sign(_ layout: Data, _ code: CGKeyCode, _ held: UInt32) -> Character? {
    var (dead, length, units) = (UInt32(0), 0, [UniChar](repeating: 0, count: 4))
    let status = layout.withUnsafeBytes { bytes -> OSStatus in
      guard let table = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return -1 }
      return UCKeyTranslate(
        table, code, UInt16(kUCKeyActionDown), held, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask),
        &dead, units.count, &length, &units)
    }
    guard status == noErr, length == 1, let scalar = Unicode.Scalar(units[0]) else { return nil }
    return Character(scalar)
  }
}

/// The signs of the layout the person has now. Only the main thread may ask the system for it, and hears of another.
final class Layout: NSObject, @unchecked Sendable {
  static let now = Layout()
  private let lock = NSLock()
  private var signs: Signs?
  private var (hasMethod, hasAny) = (true, true)
  /// Whether an input method hears the keys first, as with Chinese; taken to be so until it is known.
  var goesByMethod: Bool { lock.withLock { hasMethod } }
  /// Whether the person has one to go over to at any moment.
  var mayGoByMethod: Bool { lock.withLock { hasAny } }

  /// The system keeps such news from a program that is not in front, as this one never is, unless it is asked not to.
  @MainActor func follow() {
    read()
    for news in [kTISNotifySelectedKeyboardInputSourceChanged, kTISNotifyEnabledKeyboardInputSourcesChanged] {
      DistributedNotificationCenter.default().addObserver(
        self, selector: #selector(changed), name: Notification.Name(news! as String), object: nil, suspensionBehavior: .deliverImmediately)
    }
  }
  @objc private func changed() { DispatchQueue.main.async { MainActor.assumeIsolated { self.read() } } }
  /// An input method for another script lies over a layout with Latin letters, by which commands go.
  @MainActor private func read() {
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue() else { return }
    let read = Signs(source)
    let kind = TISCopyCurrentKeyboardInputSource().flatMap { TISGetInputSourceProperty($0.takeRetainedValue(), kTISPropertyInputSourceType) }
    let isPlain = kind.map { CFEqual(Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue(), kTISTypeKeyboardLayout) } ?? false
    let keyboards = [kTISPropertyInputSourceCategory: kTISCategoryKeyboardInputSource] as CFDictionary
    let all = TISCreateInputSourceList(keyboards, false)?.takeRetainedValue() as? [TISInputSource] ?? []
    let isAny = all.contains { one in
      TISGetInputSourceProperty(one, kTISPropertyInputSourceType).map { !CFEqual(Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue(), kTISTypeKeyboardLayout) } ?? false
    }
    lock.withLock { (signs, hasMethod, hasAny) = (read, !isPlain, isAny) }
  }
  func code(of sign: Character, withCommand held: Bool) -> CGKeyCode? {
    lock.withLock { signs }?.code(of: sign, withCommand: held)
  }
}

struct Key {
  let code: CGKeyCode
  /// What it writes, whatever the input method in use makes of the key. With something held it says nothing: an application
  /// that is told what a key writes does not look for the command it stands for.
  let text: String?

  init?(_ name: String, held: NSEvent.ModifierFlags) {
    if let code = named[name] {
      (self.code, text) = (code, nil)
    } else if name.count == 1, let code = Layout.now.code(of: Character(name), withCommand: held.contains(.command)) {
      (self.code, text) = (code, held.isEmpty ? name : nil)
    } else {
      return nil
    }
  }
}

func flags(_ held: [String]) -> NSEvent.ModifierFlags {
  let known: [String: NSEvent.ModifierFlags] = ["cmd": .command, "shift": .shift, "option": .option, "control": .control]
  return held.reduce(into: []) { flags, name in if let flag = known[name] { flags.insert(flag) } }
}
