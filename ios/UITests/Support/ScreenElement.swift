import XCTest

/// One element of a snapshot, with what the checks read from it. A value, so
/// the checks can be tested without an app.
struct ScreenElement: Equatable {
  let type: XCUIElement.ElementType
  var id = ""
  var label = ""
  var value = ""
  var placeholder = ""
  var frame = CGRect.zero
  var children: [ScreenElement] = []

  /// This element and everything under it, in the order VoiceOver's tree has.
  var all: [ScreenElement] {
    [self] + children.flatMap(\.all)
  }
}

extension ScreenElement {
  @MainActor
  init(_ snapshot: any XCUIElementSnapshot) {
    self.init(
      type: snapshot.elementType,
      id: snapshot.identifier,
      label: snapshot.label,
      value: snapshot.value.map { "\($0)" } ?? "",
      placeholder: snapshot.placeholderValue ?? "",
      frame: snapshot.frame,
      children: snapshot.children.map(ScreenElement.init)
    )
  }

  /// The types a finger acts on, by the names the lines use.
  static let interactive: [XCUIElement.ElementType: String] = [
    .button: "button", .link: "link", .switch: "switch", .toggle: "toggle",
    .textField: "text field", .secureTextField: "secure text field", .searchField: "search field",
    .textView: "text view", .slider: "slider", .stepper: "stepper",
    .segmentedControl: "segmented control", .cell: "cell", .tab: "tab"
  ]

  private static let others: [XCUIElement.ElementType: String] = [
    .staticText: "text", .image: "image", .icon: "icon", .navigationBar: "navigation bar",
    .tabBar: "tab bar", .toolbar: "toolbar", .scrollView: "scroll view", .collectionView: "collection",
    .table: "table", .alert: "alert", .sheet: "sheet", .picker: "picker", .pickerWheel: "picker wheel",
    .datePicker: "date picker", .menu: "menu", .menuItem: "menu item",
    .progressIndicator: "progress", .activityIndicator: "activity", .keyboard: "keyboard",
    .key: "key", .window: "window", .map: "map", .webView: "web view", .other: "group"
  ]

  var typeName: String {
    Self.interactive[type] ?? Self.others[type] ?? "type \(type.rawValue)"
  }

  /// What VoiceOver says of it, with the parts that change from run to run
  /// replaced: `<type>, <label>[, value: …][, placeholder: …][, id: …]`.
  /// A `dr|<step>|<role>` id is how a primitive signs its text style in a
  /// debug build, which nobody hears, so it is left out.
  var line: String {
    var parts = [typeName]
    if !label.isEmpty {
      parts.append(label)
    }
    if !value.isEmpty {
      parts.append("value: \(value)")
    }
    if !placeholder.isEmpty {
      parts.append("placeholder: \(placeholder)")
    }
    if !id.isEmpty, !id.hasPrefix("dr|") {
      parts.append("id: \(id)")
    }
    return normalised(parts.joined(separator: ", "))
  }
}
