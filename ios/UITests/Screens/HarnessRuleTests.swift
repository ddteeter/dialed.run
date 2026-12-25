import UIKit
import XCTest

/// The harness's rules over elements made up here; the app is not launched.
final class HarnessRuleTests: XCTestCase {
  func testWhatChangesFromRunToRunIsReplaced() {
    XCTAssertEqual(normalised("text, Dec 22, 6:04 AM"), "text, :when, :when")
    XCTAssertEqual(normalised("cell, 15 minutes ago, id: run.01KCZ3YQ8N4T6V7W9X0ABCDEFG"), "cell, :when, id: run.:id")
    XCTAssertEqual(normalised("text, 8 miles on Tuesday"), "text, :n miles on :when")
    XCTAssertEqual(normalised("button, Save, id: closet.add"), "button, Save, id: closet.add")
  }

  func testViewportsThatOverlapMakeOneTranscript() {
    XCTAssertEqual(Transcript.merged([], ["a"]), ["a"])
    XCTAssertEqual(Transcript.merged(["bar", "a", "b"], ["bar", "b", "c"]), ["bar", "a", "b", "c"])
    XCTAssertEqual(Transcript.merged(["a", "tabs"], ["b", "tabs"]), ["a", "b", "tabs"])
  }

  func testATranscriptLeavesOutWhatSaysNothing() {
    let root = element(.application, children: [
      element(.other, children: [ScreenElement(type: .staticText, label: "Dialed")]),
      ScreenElement(type: .other, label: "Vertical scroll bar, 2 pages"),
      ScreenElement(type: .textField, value: "Trail", placeholder: "Name"),
      element(.button)
    ])
    XCTAssertEqual(
      Transcript.lines(of: root),
      ["text, Dialed", "text field, value: Trail, placeholder: Name", "button"]
    )
  }

  func testATextStylesSignatureIsNotInTheLine() {
    XCTAssertEqual(ScreenElement(type: .staticText, id: "dr|body|ink", label: "Dialed").line, "text, Dialed")
    XCTAssertEqual(ScreenElement(type: .button, id: "closet.add", label: "Add").line, "button, Add, id: closet.add")
  }

  func testADifferenceNamesTheLinesThatChanged() {
    var transcript = Transcript()
    transcript.add(element(.application, children: [ScreenElement(type: .staticText, label: "New")]))
    XCTAssertEqual(transcript.difference(from: "text, Old\n"), "- 1: text, Old\n+ 1: text, New\n")
  }

  func testAControlUnder44PointsIsTooSmall() {
    XCTAssertEqual(smallest(element(.button, 44, 44)), 0)
    XCTAssertEqual(smallest(element(.button, 43.67, 44)), 0)
    XCTAssertEqual(smallest(element(.button, 43, 44)), 1)
    XCTAssertEqual(smallest(element(.link, 60, 20)), 1)
    XCTAssertEqual(smallest(element(.staticText, 10, 10)), 0)
  }

  func testAppleBarsAndPartsOfAControlAreExempt() {
    let small = element(.button, 20, 20)
    XCTAssertEqual(smallest(element(.navigationBar, 400, 44, children: [small])), 0)
    XCTAssertEqual(smallest(element(.tabBar, 400, 44, children: [small])), 0)
    XCTAssertEqual(smallest(element(.switch, 300, 44, children: [element(.switch, 60, 28)])), 0)
    XCTAssertEqual(smallest(element(.segmentedControl, 300, 44, children: [small])), 0)
    XCTAssertEqual(smallest(element(.cell, 300, 60, children: [small])), 1)
  }

  func testABaselineEntryCoversExactlyItsCount() {
    let issue = AuditIssue(type: "contrast", description: "Contrast nearly passed")
    func left(_ count: Int, of found: Int, state: String = "empty") -> [String] {
      let entry = AuditBaseline.Entry(
        screen: "feed", state: "empty", type: "contrast",
        description: "Contrast nearly passed", label: nil, count: count
      )
      return AuditBaseline(entries: [entry])
        .unmatched(Array(repeating: issue, count: found), screen: "feed", state: state).map(\.description)
    }
    XCTAssertEqual(left(2, of: 2), [])
    XCTAssertEqual(left(2, of: 1), ["Contrast nearly passed: the baseline says 2, found 1"])
    XCTAssertEqual(left(1, of: 2), ["Contrast nearly passed: the baseline says 1, found 2"])
    XCTAssertEqual(left(1, of: 1, state: "full"), ["Contrast nearly passed"])
  }

  func testOnlyTheWordmarksNameMayBeUnreadable() {
    func isAllowed(
      _ label: String?, type: String = "sufficientElementDescription",
      description: String = "Label not human-readable"
    ) -> Bool {
      AuditIssue(type: type, description: description, label: label).isTheWordmarksName
    }
    XCTAssertTrue(isAllowed("dialed.run"))
    XCTAssertFalse(isAllowed("dialed.run/closet"))
    XCTAssertFalse(isAllowed(nil))
    XCTAssertFalse(isAllowed("dialed.run", type: "contrast"))
    XCTAssertFalse(isAllowed("dialed.run", description: "Element has no description"))
  }

  func testAnIssueInTwoViewportsCountsOnce() {
    let issue = AuditIssue(type: "contrast", description: "Contrast failed", label: "Save")
    var reading = ScreenReading()
    reading.add(element(.application), issues: [issue])
    reading.add(element(.application), issues: [issue, issue])
    reading.add(element(.application), issues: [issue])
    XCTAssertEqual(reading.issues, [issue, issue])
  }

  func testWhatCrossesTheSideOrIsNeverReachedIsNamed() {
    var reading = ScreenReading()
    let wide = ScreenElement(type: .staticText, label: "Wide", frame: CGRect(x: 0, y: 0, width: 500, height: 40))
    let below = ScreenElement(type: .button, label: "Below", frame: CGRect(x: 0, y: 900, width: 60, height: 60))
    reading.add(element(.application, 400, 800, children: [wide, below]), issues: [])
    XCTAssertEqual(reading.pastTheEdge.map(\.element.label), ["Wide"])
    XCTAssertEqual(reading.neverReached, ["button, Below"])
    var seen = below
    seen.frame.origin.y = 700
    reading.add(element(.application, 400, 800, children: [seen]), issues: [])
    XCTAssertEqual(reading.neverReached, [])
  }

  @MainActor
  func testADarkPageIsToldFromALightOne() {
    let page = { (ground: UIColor) in
      UIGraphicsImageRenderer(size: CGSize(width: 40, height: 80)).image { context in
        ground.setFill()
        context.fill(CGRect(x: 0, y: 0, width: 40, height: 80))
      }
    }
    XCTAssertEqual(RunOptions.appearance(of: page(UIColor(white: 0.05, alpha: 1))), "dark")
    XCTAssertEqual(RunOptions.appearance(of: page(UIColor(white: 0.95, alpha: 1))), "light")
  }

  private func element(
    _ type: XCUIElement.ElementType, _ width: Double = 400, _ height: Double = 800, children: [ScreenElement] = []
  ) -> ScreenElement {
    ScreenElement(type: type, frame: CGRect(x: 0, y: 0, width: width, height: height), children: children)
  }

  private func smallest(_ child: ScreenElement) -> Int {
    TargetWalk.tooSmall(in: element(.application, children: [child])).count
  }
}
