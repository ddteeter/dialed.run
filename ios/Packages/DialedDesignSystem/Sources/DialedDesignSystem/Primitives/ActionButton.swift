public import DialedDomain
public import SwiftUI

/// A button that does something at once, in one of a form's tones.
public struct ActionButton: View {
  private let words: CopyKey
  private let tone: ButtonTone
  private let action: () -> Void

  public init(_ words: CopyKey, _ tone: ButtonTone, action: @escaping () -> Void) {
    self.words = words
    self.tone = tone
    self.action = action
  }

  public var body: some View {
    Button(action: action) { Text(verbatim: words.text) }
      .buttonStyle(ToneStyle(tone: tone))
  }
}
