import UIKit
import XCTest

/// What `test-screens --size ax5 --appearance dark --reduce-motion --record`
/// asked for (`ios/scripts/lib/plan.sh`).
struct RunOptions {
  let isLargest: Bool
  let isRecording: Bool
  private let appearance: String?
  private let isMotionReduced: Bool

  static let current = RunOptions(ProcessInfo.processInfo.environment)

  init(_ environment: [String: String]) {
    isLargest = environment["DIALED_SIZE"] == "ax5"
    isRecording = environment["A11Y_RECORD"] == "1"
    appearance = environment["DIALED_APPEARANCE"]
    isMotionReduced = environment["DIALED_REDUCE_MOTION"] == "1"
  }

  /// The app as the run asked for it, on a stub scenario or on nothing, not yet
  /// launched.
  @MainActor
  func app(scenario: String? = nil) -> XCUIApplication {
    XCUIDevice.shared.appearance = appearance == "dark" ? .dark : .light
    let app = XCUIApplication()
    app.launchArguments += [
      "-UIPreferredContentSizeCategoryName",
      isLargest ? "UICTContentSizeCategoryAccessibilityXXXL" : "UICTContentSizeCategoryL"
    ]
    if isMotionReduced {
      app.launchArguments.append("-reduceMotion")
    }
    app.launchEnvironment["DIALED_STUB_SCENARIO"] = scenario
    return app
  }

  /// Waits until the screen is drawn in the appearance the run asked for. The
  /// first screens after a switch can still be in the old one, and a dark run
  /// that was drawn light would pass without having looked at anything.
  @MainActor
  func waitForAppearance(of app: XCUIApplication, timeout: TimeInterval = 10) throws {
    guard let appearance else { return }
    let end = Date(timeIntervalSinceNow: timeout)
    while Self.appearance(of: app.screenshot().image) != appearance {
      guard Date() < end else { throw ScreenCheckError.wrongAppearance(appearance) }
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.25))
    }
  }

  /// The appearance the page is drawn in, from its left edge, where only its
  /// ground is.
  @MainActor
  static func appearance(of image: UIImage) -> String? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    format.preferredRange = .standard
    guard let edge = image.cgImage.flatMap({ $0.cropping(to: CGRect(x: 0, y: 0, width: 2, height: $0.height)) })
    else { return nil }
    let pixel = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { _ in
      UIImage(cgImage: edge).draw(in: CGRect(x: 0, y: 0, width: 1, height: 1))
    }
    // The lowest of the pixel's bytes: its alpha is always 255.
    let lowest = (pixel.cgImage?.dataProvider?.data as Data?)?.prefix(4).min()
    return lowest.map { $0 < 128 ? "dark" : "light" }
  }
}
