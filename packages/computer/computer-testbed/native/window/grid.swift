// Cells as a program of sheets has them that draws its own. Each takes the keyboard and says that it may be written in, and
// what is written in it so comes to nothing: only keys fill it, the first of them in place of all that was there. Of the
// cells of a sheet that is no longer shown nothing may be asked any more: the real ones end their application.
import AppKit

@MainActor private final class Cell: NSAccessibilityElement {
  let name: String
  let at: (row: Int, column: Int)
  unowned let grid: Grid
  /// What it is a part of: the grid, or the band over it.
  private let whole: NSView
  var held = ""
  init(_ row: Int, _ column: Int, _ grid: Grid) {
    (at, self.grid, whole) = ((row, column), grid, grid)
    name = "\("ABCDEFGHIJKLMNOPQRST".map(String.init)[column])\(row + 1)"
    super.init()
  }
  init(heading grid: Grid) {
    (at, self.grid, whole, name) = ((-1, 0), grid, grid.band, "Heading")
    super.init()
  }
  private func touched<T>(_ answer: T) -> T {
    grid.isShown(self) ? answer : { grid.gone += 1; return answer }()
  }
  override func accessibilityRole() -> NSAccessibility.Role? { .textField }
  override func accessibilityLabel() -> String? { name }
  override func accessibilityParent() -> Any? { touched(whole) }
  override func accessibilityFrame() -> NSRect {
    let box = NSRect(x: Double(at.column) * 40, y: Double(max(at.row, 0)) * 18, width: 40, height: 18)
    return whole.window?.convertToScreen(whole.convert(box, to: nil)) ?? .zero
  }
  override func accessibilityValue() -> Any? { held }
  override func setAccessibilityValue(_: Any?) { touched(()) }
  override func accessibilitySelectedTextRange() -> NSRange { touched(NSRange(location: NSNotFound, length: 0)) }
  override func setAccessibilitySelectedTextRange(_: NSRange) {}
  override func isAccessibilityFocused() -> Bool { grid.chosen === self && grid.window?.firstResponder === grid }
  override func setAccessibilityFocused(_ on: Bool) { if on { grid.choose(touched(self)) } }
  override func isAccessibilityEnabled() -> Bool { true }
}

/// What of a sheet is beside its cells, and goes with them.
final class Band: NSView {
  fileprivate var heading: Cell?
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .group }
  override func accessibilityChildren() -> [Any]? { heading.map { [$0] } }
}

final class Grid: NSView {
  let band = Band(frame: NSRect(x: 320, y: 340, width: 120, height: 24))
  private var sheets: [[Cell]] = []
  private var headings: [Cell] = []
  private var shown = 0
  fileprivate var chosen: Cell?
  private var writing: String?
  /// How often something was asked of a cell that is no longer there.
  fileprivate(set) var gone = 0
  private var moves: [String] = []

  override init(frame: NSRect) {
    super.init(frame: frame)
    // More than a look goes through, so that it forgets none of what an earlier one found.
    sheets = (0..<2).map { _ in (0..<20).flatMap { row in (0..<20).map { Cell(row, $0, self) } } }
    sheets[0][21].held = "1250"
    headings = [Cell(heading: self), Cell(heading: self)]
    band.heading = headings[0]
    choose(sheets[0][0])
  }
  required init?(coder _: NSCoder) { nil }

  fileprivate func isShown(_ cell: Cell) -> Bool { cell === headings[shown] || sheets[shown].contains { $0 === cell } }
  fileprivate func choose(_ cell: Cell) {
    guard isShown(cell) else { return }
    settle()
    chosen = cell
    moves.append(cell.name)
    window?.makeFirstResponder(self)
    NSAccessibility.post(element: cell, notification: .focusedUIElementChanged)
  }
  private func settle() {
    if let writing { chosen?.held = writing }
    writing = nil
  }
  @objc func next() {
    settle()
    shown = 1 - shown
    band.heading = headings[shown]
    chosen = nil
    choose(sheets[shown][0])
  }
  func holds() -> [String: Any] {
    let cells = sheets.enumerated().flatMap { at, cells in
      cells.filter { !$0.held.isEmpty }.map { ("\(at + 1).\($0.name)", $0.held) }
    }
    return ["cells": Dictionary(uniqueKeysWithValues: cells), "gone": gone, "moves": moves]
  }

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override func keyDown(with event: NSEvent) {
    guard let chosen else { return }
    let to: (Int, Int)
    switch event.keyCode {
    case 36: to = (chosen.at.row + 1, chosen.at.column)
    case 48: to = (chosen.at.row, chosen.at.column + 1)
    case 117: return chosen.held = ""
    default: return writing = (writing ?? "") + (event.characters ?? "")
    }
    settle()
    if let next = sheets[shown].first(where: { $0.at == to }) { choose(next) }
  }
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .table }
  override func accessibilityLabel() -> String? { "Sheet \(shown + 1)" }
  override func accessibilityChildren() -> [Any]? { sheets[shown] }
}
