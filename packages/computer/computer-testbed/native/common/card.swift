import AppKit

/// Something that the system itself carries once it is dragged. Says when it is taken, and what became of it: 0 is nothing.
final class Card: NSView, NSDraggingSource {
  private let says: (String) -> Void
  private var isTaken = false
  init(_ says: @escaping (String) -> Void) {
    self.says = says
    super.init(frame: .zero)
  }
  required init?(coder _: NSCoder) { nil }
  override func draw(_: NSRect) {
    NSColor.systemGreen.setFill()
    bounds.fill()
  }
  override func mouseDown(with _: NSEvent) { isTaken = false }
  override func mouseDragged(with event: NSEvent) {
    if isTaken { return }
    isTaken = true
    let item = NSDraggingItem(pasteboardWriter: "card" as NSString)
    item.setDraggingFrame(bounds, contents: NSImage(size: bounds.size, flipped: false) { NSColor.systemGreen.setFill(); $0.fill(); return true })
    says("drag")
    beginDraggingSession(with: [item], event: event, source: self)
  }
  func draggingSession(_: NSDraggingSession, sourceOperationMaskFor _: NSDraggingContext) -> NSDragOperation { .copy }
  func draggingSession(_: NSDraggingSession, endedAt _: NSPoint, operation: NSDragOperation) { says("drag ends \(operation.rawValue)") }
}
