public import Shell
public import SwiftUI
import DialedDesignSystem
import DialedDomain

/// The example screen's view (docs/ios/workplan/05-testing.md, section 3):
/// it binds `PlaceholderModel`, lays out primitives and calls its intents,
/// and holds no logic, formatting or literal string of its own.
public struct PlaceholderView: View {
  private let model: PlaceholderModel

  public init(model: PlaceholderModel) {
    self.model = model
  }

  public var body: some View {
    Screen(.placeholder) {
      Heading(model.title, .screen)
    }
    .onAppear(perform: model.appeared)
  }
}
