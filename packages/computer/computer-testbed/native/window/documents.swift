// What an application of documents does by itself when it is given a file. No kind of file is declared to the system, so
// this program is offered for none of the files of the person.
import AppKit

private let plain = "public.plain-text"

final class Papers: NSDocumentController {
  override var defaultType: String? { plain }
  override func typeForContents(of _: URL) throws -> String { plain }
  override func documentClass(forType _: String) -> AnyClass? { Paper.self }
}

@objc(TestbedPaper) final class Paper: NSDocument {
  private var words = ""
  override class var readableTypes: [String] { [plain] }
  override class func isNativeType(_: String) -> Bool { true }
  override func read(from data: Data, ofType _: String) throws { words = String(decoding: data, as: UTF8.self) }
  override func makeWindowControllers() {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 420, height: 300), styleMask: [.titled, .closable, .resizable],
      backing: .buffered, defer: false)
    window.isRestorable = false
    let text = NSTextView(frame: NSRect(x: 0, y: 0, width: 420, height: 300))
    text.string = words
    window.contentView = text
    place(window, CGRect(x: 860, y: 160, width: 420, height: 328))
    addWindowController(NSWindowController(window: window))
    log.write("opened", ["file": fileURL?.lastPathComponent ?? "", "window": window.windowNumber])
  }
}
