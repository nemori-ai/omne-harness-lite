import AppKit

/// Everything in this process, the engine on behalf of its pages included, asks the system for the person's
/// pasteboard by two methods of one class. Both always answer with a pasteboard of this host's own: what the person
/// copies or pastes crosses as text of a command.
@MainActor enum Pasteboard {
  private nonisolated(unsafe) static var own: NSPasteboard?

  /// False when the person's pasteboard could still be reached afterwards.
  static func keepFromPages() -> Bool {
    let named = #selector(NSPasteboard.init(name:))
    let general = #selector(getter: NSPasteboard.general)
    guard
      let byName = class_getClassMethod(NSPasteboard.self, named),
      let byGeneral = class_getClassMethod(NSPasteboard.self, general)
    else { return false }
    let mine = NSPasteboard.withUniqueName()
    own = mine

    typealias ByName = @convention(c) (AnyClass, Selector, NSString) -> NSPasteboard
    let systemByName = unsafeBitCast(method_getImplementation(byName), to: ByName.self)
    let answerByName: @convention(block) (AnyClass, NSString) -> NSPasteboard = { owner, name in
      name as String == NSPasteboard.Name.general.rawValue ? mine : systemByName(owner, named, name)
    }
    method_setImplementation(byName, imp_implementationWithBlock(answerByName))

    let answerByGeneral: @convention(block) (AnyClass) -> NSPasteboard = { _ in mine }
    method_setImplementation(byGeneral, imp_implementationWithBlock(answerByGeneral))

    return NSPasteboard.general === mine && NSPasteboard(name: .general) === mine
  }

  static var writes: Int { NSPasteboard.general.changeCount }
  static var text: String? { NSPasteboard.general.string(forType: .string) }
  static func put(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
  }

  /// The system keeps a pasteboard past the process that made it unless it is given back.
  nonisolated static func release() { own?.releaseGlobally() }
}
