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

  /// Scrolls down until `element` can be pressed, and says whether it can.
  func reach(_ element: XCUIElement) -> Bool {
    for _ in 0 ..< 6 where !element.isHittable {
      app.swipeUp()
    }
    return element.isHittable
  }

  func tab(_ name: String) -> XCUIElement {
    app.tabBars.buttons[name].firstMatch
  }

  func field(_ label: String) -> XCUIElement {
    app.textFields[label].firstMatch
  }

  func secureField(_ label: String) -> XCUIElement {
    app.secureTextFields[label].firstMatch
  }

  /// iOS offers to save a password that signed someone in, over the page. It
  /// may not, so this waits for the offer and asks nothing of it. A tap on the
  /// offer as it arrives is lost, so it gets a second before each one. So is
  /// a tap made while it is still fading, so this waits for that too.
  @discardableResult
  func refuseTheOfferToSave() -> Bool {
    let decline = button("Not Now")
    guard decline.waitForExistence(timeout: 5) else { return false }
    for _ in 0 ..< 5 where !decline.waitForNonExistence(timeout: 1) {
      decline.tap()
    }
    XCTAssertTrue(decline.waitForNonExistence(timeout: 5), "the offer to save, gone")
    return true
  }

  /// The same, where what is under the offer is the tabs.
  func declineToSaveThePassword() {
    if refuseTheOfferToSave() {
      XCTAssertTrue(
        tab("Feed").wait(for: \.isHittable, toEqual: true, timeout: 5), "the tabs, uncovered"
      )
    }
  }

  /// Logs in on the website, in the browser sheet. The page draws its labels
  /// in capitals, and iOS names its fields as they are drawn.
  func logInOnTheWebsite(as account: SeedClient.Account) {
    let website = app.webViews
    let email = website.textFields.matching(named("Email")).firstMatch
    let password = website.secureTextFields.matching(named("Password")).firstMatch
    XCTAssertTrue(email.waitForExistence(timeout: 30), "the website's Log in")
    waitForThePageToAnswer(website)
    // The password goes first: the bar over the keyboard covers its field
    // once Email has the keyboard, and never reaches Email's.
    password.tap()
    password.typeText(account.password)
    email.tap()
    email.typeText("\(account.email)\n")
    refuseTheOfferToSave()
    XCTAssertTrue(password.waitForNonExistence(timeout: 30), "still on Log in")
  }

  /// The page is drawn before its code runs, and a form sent in between
  /// comes back empty. Show does nothing until then, so it is pressed until
  /// it answers, and then pressed back.
  private func waitForThePageToAnswer(_ website: XCUIElementQuery) {
    let show = website.buttons.matching(named("Show")).firstMatch
    let hide = website.buttons.matching(named("Hide")).firstMatch
    for _ in 0 ..< 15 where !hide.exists {
      show.tap()
      _ = hide.waitForExistence(timeout: 2)
    }
    XCTAssertTrue(hide.exists, "the website's Log in, answering")
    hide.tap()
    XCTAssertTrue(show.waitForExistence(timeout: 5), "the password, hidden again")
  }

  private func named(_ label: String) -> NSPredicate {
    NSPredicate(format: "label ==[c] %@", label)
  }

  /// Puts the browser sheet away. Its button's name is iOS's own, and has
  /// changed between versions.
  func closeTheWebsite() {
    let close = app.buttons.matching(NSPredicate(format: "label IN {'Done', 'Close'}")).firstMatch
    XCTAssertTrue(close.waitForExistence(timeout: .change), "the sheet's own button")
    close.tap()
  }

  /// Waits for the page to be in the theme asked for: the first screens after
  /// a switch are still in the old one. It looks at the edge of the page, where
  /// there is only its ground.
  func isDrawn(in theme: XCUIDevice.Appearance) -> Bool {
    becomesTrue {
      let image = app.screenshot().image
      // The second byte is a color's in every order a pixel is kept in, and a
      // ground is near enough to gray for one color to say how light it is.
      let light = pixel(of: image, at: CGPoint(x: 4, y: image.size.height / 2))?[1]
      return light.map { ($0 < 128) == (theme == .dark) } ?? false
    }
  }

  /// Waits for a tile's stubbed photo, in light. It is a strong color, and the
  /// hatch and the ground are light grays, so one of its bytes is low.
  func showsItsPhoto(_ tile: XCUIElement) -> Bool {
    becomesTrue {
      let image = tile.screenshot().image
      let middle = CGPoint(x: image.size.width / 2, y: image.size.width / 2)
      return pixel(of: image, at: middle)?.min().map { $0 < 100 } ?? false
    }
  }

  private func becomesTrue(_ isTrue: () -> Bool) -> Bool {
    let end = Date.now.addingTimeInterval(10)
    repeat {
      if isTrue() {
        return true
      }
      RunLoop.current.run(until: .now.addingTimeInterval(0.25))
    } while Date.now < end
    return false
  }

  /// The four bytes of a pixel, one of which is always 255.
  private func pixel(of image: UIImage, at point: CGPoint) -> [UInt8]? {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    format.preferredRange = .standard
    let dot = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { _ in
      image.draw(at: CGPoint(x: -point.x, y: -point.y))
    }
    guard let bytes = dot.cgImage?.dataProvider?.data as Data?, bytes.count >= 4 else { return nil }
    return Array(bytes.prefix(4))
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
    XCTAssertTrue(page.screen(screen).waitForExistence(timeout: .change), screen)
    XCTAssertTrue(page.isDrawn(in: theme), "\(screen) is not drawn \(theme == .dark ? "dark" : "light")")
    return page
  }

  /// `limit` is `.session` where the app is signing in or out.
  func expect(_ element: XCUIElement, _ what: String, within limit: TimeInterval = .change) {
    XCTAssertTrue(element.waitForExistence(timeout: limit), what)
  }
}
