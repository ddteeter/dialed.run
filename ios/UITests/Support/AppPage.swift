import XCTest

/// The app on one of its screens: the one place that says how a screen's
/// parts are found.
@MainActor
struct AppPage {
  let app: XCUIApplication

  func screen(_ name: String) -> XCUIElement {
    app.descendants(matching: .any)["screen.\(name)"].firstMatch
  }

  func heading(_ label: String) -> XCUIElement {
    app.staticTexts[label].firstMatch
  }

  /// Text by what it says somewhere in it.
  func text(containing words: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
  }

  func button(_ label: String) -> XCUIElement {
    app.buttons[label].firstMatch
  }

  func field(_ label: String) -> XCUIElement {
    app.textFields[label].firstMatch
  }

  func secureField(_ label: String) -> XCUIElement {
    app.secureTextFields[label].firstMatch
  }

  /// iOS offers to save a password that signed someone in, over the page. It
  /// may not, so this waits for the offer and asks nothing of it. A tap made
  /// while the offer is still fading is lost, so it waits for that too.
  func declineToSaveThePassword() {
    let decline = button("Not Now")
    if decline.waitForExistence(timeout: 5) {
      decline.tap()
      XCTAssertTrue(decline.waitForNonExistence(timeout: 5), "the offer to save, gone")
    }
  }

  /// Waits for the page to be in the theme asked for: the first screens after
  /// a switch are still in the old one. It looks at the edge of the page, where
  /// there is only its ground.
  func isDrawn(in theme: XCUIDevice.Appearance) -> Bool {
    let end = Date.now.addingTimeInterval(10)
    repeat {
      let light = lightness(atTheEdgeOf: app.screenshot().image)
      if let light, (light < 0.5) == (theme == .dark) {
        return true
      }
      RunLoop.current.run(until: .now.addingTimeInterval(0.25))
    } while Date.now < end
    return false
  }

  /// From 0, black, to 1, white.
  private func lightness(atTheEdgeOf image: UIImage) -> Double? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    format.preferredRange = .standard
    let dot = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { _ in
      image.draw(at: CGPoint(x: -4, y: -image.size.height / 2))
    }
    // The second byte is a color's in every order a pixel is kept in, and a
    // ground is near enough to gray for one color to say how light it is.
    guard let bytes = dot.cgImage?.dataProvider?.data as Data?, bytes.count > 1 else { return nil }
    return Double(bytes[1]) / 255
  }

  /// A closet piece, by what is said first: its name.
  func piece(_ name: String) -> XCUIElement {
    app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH %@", "\(name), ")).firstMatch
  }
}

@MainActor
extension XCTestCase {
  /// Launches the app in a state its debug hooks play, with no server, and
  /// waits for `screen`.
  func launchStubbed(
    _ scenario: String, on screen: String, _ theme: XCUIDevice.Appearance = .light,
    size: String = "UICTContentSizeCategoryL"
  ) -> AppPage {
    XCUIDevice.shared.appearance = theme
    let app = XCUIApplication()
    app.launchArguments += ["-UIPreferredContentSizeCategoryName", size]
    app.launchEnvironment["DIALED_STUB_SCENARIO"] = scenario
    app.launch()
    let page = AppPage(app: app)
    XCTAssertTrue(page.screen(screen).waitForExistence(timeout: 10), screen)
    XCTAssertTrue(page.isDrawn(in: theme), "\(screen) is not drawn \(theme == .dark ? "dark" : "light")")
    return page
  }

  func expect(_ element: XCUIElement, _ what: String) {
    XCTAssertTrue(element.waitForExistence(timeout: 5), what)
  }
}
