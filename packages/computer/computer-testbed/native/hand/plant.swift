// Disturbs the person on purpose, one part of the seat at a time, saying when: a witness that misses one of these is no
// witness. Each part is put back as it was.
import AppKit
import Carbon.HIToolbox

@MainActor final class Planter {
  private let panel: NSPanel
  private let person: pid_t
  private let other: pid_t

  init(person: pid_t, other: pid_t) {
    self.person = person
    self.other = other
    let near = windowOf(person)?.bounds ?? CGRect(x: 200, y: 200, width: 400, height: 300)
    let top = NSScreen.screens[0].frame.maxY
    let frame = NSRect(x: near.minX + 40, y: top - near.minY - 140, width: 160, height: 100)
    panel = KeyPanel(
      contentRect: frame, styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.title = "Planted"
    panel.isReleasedWhenClosed = false
  }

  func all() async {
    await plant("order") { self.panel.orderFrontRegardless() } back: { self.panel.orderOut(nil) }
    await plant("keyboard") { self.panel.makeKeyAndOrderFront(nil) } back: { self.panel.orderOut(nil) }
    await plant("front") { self.bring(self.other) } back: { self.bring(self.person) }
    await plantInputSource()
    let at = CGEvent(source: nil)?.location ?? .zero
    await plant("pointer") { CGWarpMouseCursorPosition(CGPoint(x: at.x + 1, y: at.y)) } back: {
      CGWarpMouseCursorPosition(at)
    }
    let kept = copied()
    await plant("pasteboard") {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString("planted", forType: .string)
    } back: {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.writeObjects(kept)
    }
  }

  /// The system lets no program in the background put itself in front; asked to open another one, it obliges.
  private func bring(_ pid: pid_t) {
    guard let app = NSRunningApplication(processIdentifier: pid)?.bundleURL else { return }
    NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())
  }

  private func plant(_ part: String, _ disturb: () -> Void, back: () -> Void) async {
    let from = nowNs()
    disturb()
    try? await Task.sleep(for: .milliseconds(300))
    back()
    try? await Task.sleep(for: .milliseconds(500))
    log.write("claim", ["part": part, "from": from, "to": nowNs()])
  }

  private func plantInputSource() async {
    let wanted = [kTISPropertyInputSourceIsSelectCapable: true, kTISPropertyInputSourceIsEnabled: true]
    let all = TISCreateInputSourceList(wanted as CFDictionary, false)?.takeRetainedValue() as? [TISInputSource] ?? []
    guard let mine = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
      let other = all.first(where: { !CFEqual($0, mine) && keyboardKind($0) })
    else { return log.write("cannot-plant", ["part": "input-source", "sources": all.count]) }
    await plant("input-source") { TISSelectInputSource(other) } back: { TISSelectInputSource(mine) }
  }
  private func keyboardKind(_ one: TISInputSource) -> Bool {
    guard let raw = TISGetInputSourceProperty(one, kTISPropertyInputSourceCategory) else { return false }
    let category = Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue()
    return CFEqual(category, kTISCategoryKeyboardInputSource)
  }
  private func copied() -> [NSPasteboardItem] {
    (NSPasteboard.general.pasteboardItems ?? []).map { item in
      let copy = NSPasteboardItem()
      for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
      return copy
    }
  }
}

private final class KeyPanel: NSPanel {
  override var canBecomeKey: Bool { true }
}
