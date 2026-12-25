import Foundation
import XCTest

/// Carries out a probe's steps on the app. It finds what it taps the way a
/// page object does: by identifier, among the elements a person can operate.
@MainActor
struct ProbeDriver {
  struct NotFound: Error, CustomStringConvertible {
    let what: String
    var description: String {
      "nothing on screen is \(what)"
    }
  }

  private static let timeout: TimeInterval = 10

  let app: XCUIApplication
  /// Where the pictures go: the run's `checks` folder.
  let output: URL

  /// Launches as the first step says, or signed out and unstubbed, and
  /// does the rest.
  func run(_ steps: [ProbeStep]) async throws {
    try await launch(steps.first)
    for step in steps {
      try perform(step)
    }
  }

  private func launch(_ first: ProbeStep?) async throws {
    switch first {
    case let .stub(scenario):
      app.launchEnvironment["DIALED_STUB_SCENARIO"] = scenario
      app.launch()
    case let .seed(scenario):
      let seed = try SeedClient()
      let account = try await seed.account(journey: "probe")
      _ = try await seed.seed(scenario, for: account)
      try app.launch(as: account)
    default:
      app.launch()
    }
  }

  private func perform(_ step: ProbeStep) throws {
    switch step {
    case .stub, .seed:
      break
    case let .wait(screen):
      let root = app.descendants(matching: .any)["screen.\(screen)"].firstMatch
      guard root.waitForExistence(timeout: Self.timeout) else {
        throw NotFound(what: "screen \(screen)")
      }
    case let .tap(id):
      try control(id).tap()
    case let .type(id, text):
      let field = try control(id)
      field.tap()
      field.typeText(text)
    case let .scroll(direction):
      try scroll(direction)
    case let .check(state):
      try picture(state)
    }
  }

  private func control(_ id: String) throws -> XCUIElement {
    let kinds = [
      app.buttons, app.links, app.switches, app.cells, app.textFields,
      app.secureTextFields, app.searchFields, app.textViews
    ]
    // One wait for all of them, then a look at each kind.
    _ = app.descendants(matching: .any)[id].firstMatch.waitForExistence(timeout: Self.timeout)
    guard let found = kinds.map({ $0[id].firstMatch }).first(where: \.exists) else {
      throw NotFound(what: "a control with the identifier \(id)")
    }
    return found
  }

  /// Most of a screen, on the screen's own list, never on the whole app.
  private func scroll(_ direction: ProbeStep.Direction) throws {
    let lists = [app.collectionViews.firstMatch, app.scrollViews.firstMatch]
    guard let list = lists.first(where: \.exists) else {
      throw NotFound(what: "a list or a scroll view")
    }
    switch direction {
    case .downward: list.swipeUp()
    case .upward: list.swipeDown()
    }
  }

  private func picture(_ state: String) throws {
    let file = output.appending(path: "\(state).png")
    try app.screenshot().pngRepresentation.write(to: file)
    let line = Data("SHOT \(file.path(percentEncoded: false))\n".utf8)
    let list = output.appending(path: "probe.txt")
    let sofar = (try? Data(contentsOf: list)) ?? Data()
    try (sofar + line).write(to: list)
  }
}
