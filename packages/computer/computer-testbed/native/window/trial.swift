// What the trials of the five ways act on, each saying what reached it.
import AppKit

private final class Tile: NSView {
  override init(frame: NSRect) {
    super.init(frame: frame)
    addTrackingArea(
      NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways], owner: self))
  }
  required init?(coder _: NSCoder) { nil }
  override func draw(_: NSRect) {
    NSColor.systemTeal.setFill()
    bounds.fill()
  }
  override func mouseEntered(with _: NSEvent) { log.write("effect", ["what": "hover"]) }
  override func mouseMoved(with _: NSEvent) { log.write("effect", ["what": "hover"]) }
}
private final class Upright: NSView {
  override var isFlipped: Bool { true }
}

@MainActor final class Trial: NSObject, NSTextViewDelegate {
  let view: NSView = Upright(frame: NSRect(x: 0, y: 0, width: 460, height: 320))
  private var places: [String: [Double]] = [:]
  private var shown: [String: NSView] = [:]

  override init() {
    super.init()
    let tall = Upright(frame: NSRect(x: 0, y: 0, width: 160, height: 2000))
    let scroll = NSScrollView()
    scroll.documentView = tall
    scroll.hasVerticalScroller = true
    scroll.contentView.postsBoundsChangedNotifications = true
    NotificationCenter.default.addObserver(
      forName: NSView.boundsDidChangeNotification, object: scroll.contentView, queue: nil
    ) { _ in log.write("effect", ["what": "scroll"]) }
    add("scroll", scroll, (20, 20, 180, 110))
    add("drag", NSSlider(value: 0.05, minValue: 0, maxValue: 1, target: self, action: #selector(slid)), (240, 20, 200, 26))
    let text = NSTextView()
    text.string = "The quick brown fox jumps over the lazy dog"
    text.font = .systemFont(ofSize: 13)
    text.delegate = self
    add("select", text, (20, 150, 420, 40))
    add("hover", Tile(frame: NSRect(x: 0, y: 0, width: 100, height: 60)), (20, 220, 100, 60))
    add("click", NSButton(title: "Press", target: self, action: #selector(pressed)), (240, 220, 120, 32))
  }
  private func add(_ name: String, _ one: NSView, _ box: (Double, Double, Double, Double)) {
    one.frame = NSRect(x: box.0, y: box.1, width: box.2, height: box.3)
    view.addSubview(one)
    shown[name] = one
  }
  @objc private func slid() { log.write("effect", ["what": "drag"]) }
  @objc private func pressed() { log.write("effect", ["what": "click"]) }
  func textViewDidChangeSelection(_ notification: Notification) {
    guard let text = notification.object as? NSTextView, text.selectedRange().length > 0 else { return }
    log.write("effect", ["what": "select", "length": text.selectedRange().length])
  }

  /// Where each of them is, from the top left corner of the window.
  func tell(_ window: NSWindow) {
    let places = shown.mapValues { one -> [Double] in
      let box = one.convert(one.bounds, to: nil)
      return [box.minX, window.frame.height - box.maxY, box.width, box.height]
    }
    log.write("places", ["places": places, "window": window.windowNumber])
  }
}
