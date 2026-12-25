public import DialedDomain
public import SwiftUI
import DialedDesignCore

/// Words that open a page of the website. They carry the arrow, and VoiceOver
/// adds that they open the web (iOS-1 item 10e).
public struct WebLink: View {
  private let words: CopyKey
  private let action: () -> Void

  public init(_ words: CopyKey, action: @escaping () -> Void) {
    self.words = words
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: Space.step1) {
        Text(verbatim: words.text)
          .underline()
          .lettered(TypeStep.small, .ink, .semibold)
          .multilineTextAlignment(.leading)
        Icon(.openWeb, size: 14, beside: TypeStep.small)
          .foregroundStyle(.role(.ink))
      }
      .frame(minHeight: Height.target)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(words.openingTheWeb)
  }
}

/// A button that opens a page of the website, for the one thing a screen is
/// about.
public struct WebButton: View {
  private let words: CopyKey
  private let tone: ButtonTone
  private let action: () -> Void

  public init(_ words: CopyKey, _ tone: ButtonTone, action: @escaping () -> Void) {
    self.words = words
    self.tone = tone
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: Space.step2) {
        Text(verbatim: words.text)
        Icon(.openWeb, size: 16)
      }
    }
    .buttonStyle(ToneStyle(tone: tone))
    .accessibilityLabel(words.openingTheWeb)
  }
}

extension CopyKey {
  /// What VoiceOver says for whatever opens the website.
  var openingTheWeb: String {
    "\(text), \(CopyKey.action(.opensTheWeb).text)"
  }
}
