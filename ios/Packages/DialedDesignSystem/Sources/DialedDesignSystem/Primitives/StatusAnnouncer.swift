public import SwiftUI

/// The one voice a screen speaks with. `Screen` puts it in the environment, so
/// a screen has one, and what it says is one sentence for one event.
public struct StatusAnnouncer {
  private let post: (AttributedString) -> Void

  public init() {
    self.init { AccessibilityNotification.Announcement($0).post() }
  }

  /// A test or a specimen hears what would be said.
  public init(post: @escaping (AttributedString) -> Void) {
    self.post = post
  }

  /// Says a sentence. The high priority is a guess until it is heard on an
  /// iPhone (design 406, "Announce, then move focus"): it should keep a move of
  /// focus straight after from cutting the sentence off.
  public func say(_ sentence: String) {
    var words = AttributedString(sentence)
    words.accessibilitySpeechAnnouncementPriority = .high
    post(words)
  }
}

public extension EnvironmentValues {
  @Entry var announcer = StatusAnnouncer()
}

public extension View {
  /// Moves VoiceOver here each time the value changes: to a heading a screen
  /// lands on, or back to the control a sheet was opened from. Arriving on the
  /// screen moves nothing.
  func takesFocus(with value: some Equatable) -> some View {
    modifier(TakesFocus(value: value))
  }
}

private struct TakesFocus<Value: Equatable>: ViewModifier {
  @AccessibilityFocusState private var isFocused: Bool
  let value: Value

  func body(content: Content) -> some View {
    content
      .accessibilityFocused($isFocused)
      .onChange(of: value) { isFocused = true }
  }
}
