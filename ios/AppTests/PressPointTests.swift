import Closet
@testable import Dialed
import Gates
import SwiftUI
import Testing
import UIKit

/// Where a press by an assistive technology lands on a field whose label says
/// more than its name. Its place takes the label in. A text field takes a press
/// anywhere in that place, so the press has to move with it as the form is
/// scrolled. A menu opens only from its box. It reads what SwiftUI says to one,
/// which `ios/scripts/test-hosted` turns on.
@MainActor
struct PressPointTests {
  private struct Heard {
    let label: String
    let frame: CGRect
    let press: CGPoint
  }

  @Test(arguments: [DynamicTypeSize.large, .xxxLarge, .accessibility2, .accessibility5])
  func `a press lands on the field or the menu it is for, once scrolled to`(size: DynamicTypeSize) async throws {
    let window = try await filledForm(size)
    defer { window.isHidden = true }
    // Read before the scroll too, so that a place kept from then is seen.
    let before = heard(in: window)
    let form = try #require(scrollViews(in: window).max { $0.contentSize.height < $1.contentSize.height })
    form.setContentOffset(CGPoint(x: 0, y: form.contentOffset.y + 120), animated: false)
    try await Task.sleep(for: .seconds(1))
    let after = heard(in: window)

    for label in ["Product link, optional", "Brand, From link", "Model / name, From link", "Size"] {
      let old = try #require(before.first { $0.label == label }, "\(label)")
      let field = try #require(after.first { $0.label == label }, "\(label)")
      #expect(abs(old.frame.minY - field.frame.minY - 120) < 2, "\(label), scrolled")
      #expect(field.frame.insetBy(dx: 0, dy: 2).contains(field.press), "\(label)")
      #expect(abs(old.press.y - field.press.y - 120) < 2, "\(label), the press with it")
    }

    // A menu with a plain label is as high as its box.
    let plain = try #require(after.first { $0.label == "Gender" }).frame.height
    for label in ["Gender", "Category, From link", "Layer, From link", "Weight, From link", "Fabric, From link"] {
      let menu = try #require(after.first { $0.label == label }, "\(label)")
      #expect(abs(menu.press.y - (menu.frame.maxY - plain / 2)) < 2, "\(label)")
    }
  }

  /// "Add a piece", filled from a link.
  private func filledForm(_ size: DynamicTypeSize) async throws -> UIWindow {
    let root = CompositionRoot(environment: ["DIALED_STUB_SCENARIO": "closetFull"])
    let model = root.rootModel()
    let closet = root.closetModel(root: model)
    await closet.load()
    closet.add()
    let adding = try root.addingPiece(
      #require(closet.adding), root: model, photoLanded: closet.photoLanded
    )
    adding.form.pasted = "janji.com/rover"
    let scene = try #require(
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    )
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIHostingController(
      rootView: AddPieceScreen(adding) { _ in nil }.environment(\.dynamicTypeSize, size)
    )
    window.makeKeyAndVisible()
    await adding.form.submitLink()
    for _ in 0 ..< 100 where !fields(in: window).contains(where: { $0.accessibilityLabel == "Brand, From link" }) {
      try await Task.sleep(for: .milliseconds(100))
    }
    try await Task.sleep(for: .seconds(1))
    return window
  }

  private func heard(in window: UIWindow) -> [Heard] {
    elements(of: window).compactMap(Self.heard)
  }

  private func scrollViews(in view: UIView) -> [UIScrollView] {
    [view as? UIScrollView].compactMap(\.self) + view.subviews.flatMap(scrollViews)
  }

  private static func heard(_ element: NSObject) -> Heard? {
    guard element.isAccessibilityElement, let label = element.accessibilityLabel else { return nil }
    return Heard(label: label, frame: element.accessibilityFrame, press: element.accessibilityActivationPoint)
  }

  private func fields(in view: UIView) -> [UITextField] {
    [view as? UITextField].compactMap(\.self) + view.subviews.flatMap(fields)
  }

  private func elements(of element: NSObject) -> [NSObject] {
    let count = element.accessibilityElementCount()
    let children = count == NSNotFound
      ? [] : (0 ..< count).compactMap { element.accessibilityElement(at: $0) as? NSObject }
    let views = (element as? UIView)?.subviews ?? []
    return [element] + (children + views).flatMap(elements)
  }
}
