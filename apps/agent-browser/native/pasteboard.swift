import AppKit

/// Everything in this process, the engine on behalf of its pages included, asks the system for the person's
/// pasteboard by two methods of one class. Both answer with a pasteboard of this host's own until a window is shown.
@MainActor enum Pasteboard {
  private nonisolated(unsafe) static var own: NSPasteboard?

  /// False when the person's pasteboard could still be reached afterwards.
  static func keepFromPages(unless shown: @escaping @MainActor () -> Bool) -> Bool {
    let named = #selector(NSPasteboard.init(name:))
    let general = #selector(getter: NSPasteboard.general)
    guard
      let byName = class_getClassMethod(NSPasteboard.self, named),
      let byGeneral = class_getClassMethod(NSPasteboard.self, general)
    else { return false }
    let mine = NSPasteboard.withUniqueName()
    own = mine
    let persons = { Thread.isMainThread && MainActor.assumeIsolated { shown() } }

    typealias ByName = @convention(c) (AnyClass, Selector, NSString) -> NSPasteboard
    let systemByName = unsafeBitCast(method_getImplementation(byName), to: ByName.self)
    let answerByName: @convention(block) (AnyClass, NSString) -> NSPasteboard = { owner, name in
      name as String == NSPasteboard.Name.general.rawValue && !persons()
        ? mine : systemByName(owner, named, name)
    }
    method_setImplementation(byName, imp_implementationWithBlock(answerByName))

    typealias ByGeneral = @convention(c) (AnyClass, Selector) -> NSPasteboard
    let systemByGeneral = unsafeBitCast(method_getImplementation(byGeneral), to: ByGeneral.self)
    let answerByGeneral: @convention(block) (AnyClass) -> NSPasteboard = { owner in
      persons() ? systemByGeneral(owner, general) : mine
    }
    method_setImplementation(byGeneral, imp_implementationWithBlock(answerByGeneral))

    return NSPasteboard.general === mine && NSPasteboard(name: .general) === mine
  }

  /// The system keeps a pasteboard past the process that made it unless it is given back.
  nonisolated static func release() { own?.releaseGlobally() }
}
