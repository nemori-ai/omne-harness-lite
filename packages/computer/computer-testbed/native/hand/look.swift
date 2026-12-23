// Reads one window off its picture alone: the words in it by recognition, and how much is drawn in given places.
import AppKit
import ScreenCaptureKit
import Vision

func look(at id: UInt32, places: [String: CGRect]) async throws {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
  guard let window = content.windows.first(where: { $0.windowID == id }) else {
    return log.write("stopped", ["why": "no such window"])
  }
  let settings = SCStreamConfiguration()
  settings.width = Int(window.frame.width * 2)
  settings.height = Int(window.frame.height * 2)
  settings.ignoreShadowsSingleWindow = true
  settings.scalesToFit = true
  settings.showsCursor = false
  let filter = SCContentFilter(desktopIndependentWindow: window)
  let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings)
  let (width, height) = (Double(image.width) / 2, Double(image.height) / 2)
  let reading = VNRecognizeTextRequest()
  reading.usesLanguageCorrection = false
  try VNImageRequestHandler(cgImage: image).perform([reading])
  log.write("words", ["words": (reading.results ?? []).compactMap { one -> [String: Any]? in
    guard let text = one.topCandidates(1).first?.string else { return nil }
    let box = one.boundingBox
    return ["text": text, "box": [box.minX * width, (1 - box.maxY) * height, box.width * width, box.height * height]]
  }])
  for (name, place) in places {
    let part = place.applying(CGAffineTransform(scaleX: 2, y: 2)).integral
    guard let crop = image.cropping(to: part), let (ink, right) = drawn(crop) else { continue }
    log.write("drawn", ["id": name, "ink": ink, "right": right])
  }
  if let path = argument("png") {
    try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
  }
}

/// How far the pixels are from the ground they stand on, in all, and where from left to right the weight of it lies.
private func drawn(_ image: CGImage) -> (Double, Double)? {
  let (width, height) = (image.width, image.height)
  var grey = [UInt8](repeating: 0, count: width * height)
  guard
    let context = CGContext(
      data: &grey, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
  else { return nil }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  let ground = Int(grey[0])
  var (ink, moment) = (0.0, 0.0)
  for (at, value) in grey.enumerated() {
    let far = Double(abs(Int(value) - ground))
    ink += far
    moment += far * Double(at % width)
  }
  return (ink / Double(width * height), ink == 0 ? 0 : moment / ink / Double(width))
}
