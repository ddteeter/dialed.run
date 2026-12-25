import XCTest

/// Every control a finger acts on is at least 44 points each way
/// (docs/ios/workplan/05-testing.md, section 5, layer B). Apple's audit misses
/// a small button, so this has no baseline.
enum TargetWalk {
  static let smallest = 44.0
  /// A frame of 43.67 is 44 drawn on a 3x screen.
  private static let slack = 0.5

  /// The controls under `root` that are too small and on screen. Apple's own
  /// controls in a navigation or tab bar are exempt by where they are, and one
  /// inside a control of the same type is part of it: a switch has a switch
  /// in it, a segmented control its segments.
  static func tooSmall(in root: ScreenElement) -> [ScreenElement] {
    walk(root, inside: [], window: root.frame)
  }

  private static func walk(
    _ element: ScreenElement, inside parents: [XCUIElement.ElementType], window: CGRect
  ) -> [ScreenElement] {
    if [.navigationBar, .tabBar, .keyboard].contains(element.type) {
      return []
    }
    let isPart = parents.contains(element.type) || parents.contains(.segmentedControl)
    let isChecked = ScreenElement.interactive[element.type] != nil && !isPart
      && !element.frame.isEmpty && window.intersects(element.frame)
    let isSmall = min(element.frame.width, element.frame.height) < smallest - slack
    return (isChecked && isSmall ? [element] : [])
      + element.children.flatMap { walk($0, inside: parents + [element.type], window: window) }
  }
}
