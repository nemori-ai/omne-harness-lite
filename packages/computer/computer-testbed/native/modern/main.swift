// The window of the trials made with SwiftUI alone, as an application of that kind makes it. Its model is what it was told.
import SwiftUI

@MainActor final class Model: ObservableObject {
  @Published var field = "" { didSet { if field != oldValue { log.write("handled") } } }
  @Published var editor = ""
  @Published var choice = "One"
  @Published var rows: Set<Int> = []
  @Published var on = false
  @Published var tab = "First"
  @Published var slider = 0.05
  @Published var pressed = 0
  @Published var flagged = 0
  @Published var doubled = 0
  @Published var chosen = ""

  func setBack(_ order: [String: Any]) {
    (field, editor, choice, rows, on, tab) = ("", "", "One", [], false, "First")
    (slider, pressed, flagged, doubled, chosen) = (0.05, 0, 0, 0, "")
  }
  func holds() -> [String: Any] {
    [
      "field": field, "editor": editor, "choice": choice, "rows": rows.sorted(), "on": on, "tab": tab,
      "slider": (slider * 1e4).rounded() / 1e4, "pressed": pressed, "flagged": flagged, "doubled": doubled,
      "chosen": chosen,
    ]
  }
}

struct Content: View {
  @ObservedObject var model: Model
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        TextField("City", text: $model.field).accessibilityIdentifier("field").frame(width: 200)
        Picker("Size", selection: $model.choice) {
          ForEach(["One", "Two", "Three", "New York"], id: \.self) { Text($0) }
        }.accessibilityIdentifier("choice").frame(width: 180)
      }
      TextEditor(text: $model.editor).accessibilityIdentifier("editor").frame(width: 400, height: 50)
      HStack {
        Toggle("Express", isOn: $model.on).accessibilityIdentifier("on")
        Button("Press") { model.pressed += 1 }.accessibilityIdentifier("button")
        Menu("More") {
          Button("Alpha") { model.chosen = "Alpha" }
          Button("Beta") { model.chosen = "Beta" }
        }.accessibilityIdentifier("menu").frame(width: 90)
      }
      Slider(value: $model.slider).accessibilityIdentifier("slider").frame(width: 220)
      List(0..<12, id: \.self, selection: $model.rows) { row in
        Text("Item \(row)").accessibilityIdentifier("row-\(row)")
          .accessibilityAction(named: "Flag") { model.flagged += 1 }
      }
      .contextMenu(forSelectionType: Int.self) { _ in EmptyView() } primaryAction: { _ in model.doubled += 1 }
      .accessibilityIdentifier("rows").frame(width: 400, height: 150)
      TabView(selection: $model.tab) {
        Text("one").tabItem { Text("First") }.tag("First")
        Text("two").tabItem { Text("Second") }.tag("Second")
      }.accessibilityIdentifier("tabs").frame(width: 400, height: 70)
    }.padding(12).frame(width: 440, height: 480)
  }
}

@MainActor final class Owner: NSObject, NSApplicationDelegate {
  static let model = Model()
  private var window: NSWindow?
  private var ledger: Ledger?
  private var size = CGSize.zero

  func applicationDidFinishLaunching(_: Notification) {
    NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { event in
      log.write("key", ["chars": event.characters ?? "", "window": event.windowNumber])
      return event
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { self.settle() }
    DispatchQueue.main.asyncAfter(deadline: .now() + number("seconds", 60)) { exit(0) }
  }
  private func settle(_ left: Int = 40) {
    guard let window = NSApp.windows.first(where: { $0.styleMask.contains(.titled) }) else {
      // On a busy machine it takes its time.
      if left > 0 { return DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.settle(left - 1) } }
      return log.write("stopped", ["why": "SwiftUI opened no window"])
    }
    self.window = window
    window.isRestorable = false
    size = window.frame.size
    place(window, CGRect(origin: wantedPlace().origin, size: size))
    window.orderFrontRegardless()
    ledger = Ledger(holds: { [unowned self] in holds() }, obey: { [unowned self] in obey($0) })
    log.write("ready", ["pid": Int(getpid()), "window": window.windowNumber, "kind": "\(type(of: window))"])
  }
  private func holds() -> [String: Any] {
    guard let window else { return [:] }
    let mine: [String: Any] = [
      "minimized": window.isMiniaturized, "visible": window.isVisible, "frame": placeOf(window),
    ]
    return mine.merging(Owner.model.holds()) { mine, _ in mine }
  }
  private func obey(_ order: [String: Any]) {
    Owner.model.setBack(order)
    guard let window else { return }
    let small = order["minimized"] as? Bool ?? false
    if small != window.isMiniaturized { small ? window.miniaturize(nil) : window.deminiaturize(nil) }
    if !small { place(window, CGRect(origin: wantedPlace().origin, size: size)) }
  }
}

struct Modern: App {
  @NSApplicationDelegateAdaptor(Owner.self) private var owner
  var body: some Scene {
    WindowGroup("Testbed modern") { Content(model: Owner.model) }.windowResizability(.contentMinSize).commands {
      CommandGroup(after: .newItem) { Button("Mark") { Owner.model.pressed += 1 } }
    }
  }
}
leaveIfOver()
Modern.main()
