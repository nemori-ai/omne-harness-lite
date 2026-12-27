import AppKit
import ImageIO
import ScreenCaptureKit

/// Without the filters of the format: they take twice the time of the rest and save nothing on what a screen shows.
func encoded(_ image: CGImage) -> Data? {
  let data = NSMutableData()
  guard let file = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil) else { return nil }
  let plain = [kCGImagePropertyPNGDictionary: [kCGImagePropertyPNGCompressionFilter: 8]] as CFDictionary
  CGImageDestinationAddImage(file, image, plain)
  return CGImageDestinationFinalize(file) ? data as Data : nil
}

/// What has to be asked of the application for a picture of its window: what to paint over, and where the one element is.
struct Places: Sendable {
  let hidden: [CGRect]
  let element: CGRect?

  init(in window: Window, of id: String?) throws {
    hidden = try secretPlaces(in: window)
    element = try id.map {
      guard let one = try window.part($0), let box = try Box(one) else { throw Refused.gone }
      return box.frame
    }
  }
}

private func pixels(of number: CGWindowID) async throws -> (image: CGImage, frame: CGRect, dense: Double) {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
  guard let shown = content.windows.first(where: { $0.windowID == number }) else { throw Refused.gone }
  guard shown.isOnScreen else { throw Refused.notOnScreen }
  let frame = shown.frame
  let filter = SCContentFilter(desktopIndependentWindow: shown)
  let settings = SCStreamConfiguration()
  let dense = Double(filter.pointPixelScale)
  settings.width = Int(frame.width * dense)
  settings.height = Int(frame.height * dense)
  settings.scalesToFit = true
  settings.showsCursor = false
  settings.ignoreShadowsSingleWindow = true
  return (try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings), frame, dense)
}

/// How light each part of a window is, in 32 rows of 32, from 0 to 255: whether something moves, and nothing that can be read.
func glance(at number: CGWindowID) async throws -> [Int] {
  let (whole, side) = (try await pixels(of: number).image, 32)
  var light = [UInt8](repeating: 0, count: side * side)
  light.withUnsafeMutableBytes { cells in
    let canvas = CGContext(
      data: cells.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side, space: CGColorSpaceCreateDeviceGray(),
      bitmapInfo: CGImageAlphaInfo.none.rawValue)
    canvas?.interpolationQuality = .medium
    canvas?.draw(whole, in: CGRect(x: 0, y: 0, width: side, height: side))
  }
  return light.map(Int.init)
}

/// One window's own pixels, its password fields painted over before anything leaves this process. `asked`: a part of it.
func picture(
  of number: CGWindowID, longSide: Double, asked wanted: CGRect?, places: () async throws -> Places
) async throws -> (png: Data, width: Int, height: Int, part: CGRect, window: CGSize) {
  let (whole, frame, dense) = try await pixels(of: number)
  let asked = try await places()
  var part = CGRect(origin: .zero, size: frame.size)
  if let wanted {
    part = wanted.intersection(part)
    guard !part.isEmpty else { throw Refused.notOnScreen }
  } else if let element = asked.element {
    part = element.offsetBy(dx: -frame.minX, dy: -frame.minY).intersection(part)
    guard !part.isEmpty else { throw Refused.notOnScreen }
  }
  // Who asks for a part of it wants it larger, also than it was drawn: what is small in a picture is lost on whoever looks.
  let scale = min(longSide / max(part.width, part.height), max(dense, 2) * (wanted == nil ? 1 : 3))
  let (width, height) = (max(Int(part.width * scale), 1), max(Int(part.height * scale), 1))
  guard
    let canvas = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { throw Refused.gone }
  canvas.interpolationQuality = .high
  /// From points of the window, counted from its top left corner, to the canvas, which counts from below.
  func place(_ box: CGRect) -> CGRect {
    CGRect(
      x: (box.minX - part.minX) * scale, y: Double(height) - (box.maxY - part.minY) * scale, width: box.width * scale,
      height: box.height * scale)
  }
  canvas.draw(whole, in: place(CGRect(origin: .zero, size: frame.size)))
  canvas.setFillColor(CGColor(gray: 0.2, alpha: 1))
  for box in asked.hidden { canvas.fill(place(box.offsetBy(dx: -frame.minX, dy: -frame.minY).insetBy(dx: -1, dy: -1))) }
  guard let image = canvas.makeImage(),
    let png = encoded(image)
  else { throw Refused.gone }
  return (png, width, height, part, frame.size)
}
