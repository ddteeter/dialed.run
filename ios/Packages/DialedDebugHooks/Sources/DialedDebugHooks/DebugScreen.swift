public import SwiftUI

/// The app, or the specimen a test run asked for in its place. In Release it
/// is always the app.
public struct DebugScreen<Content: View>: View {
  private let settings: DebugSettings
  private let content: Content

  public init(_ settings: DebugSettings, @ViewBuilder content: () -> Content) {
    self.settings = settings
    self.content = content()
  }

  public var body: some View {
    #if DEBUG
      switch settings.specimen {
      case .color: ColorSpecimen()
      case .icon: IconSpecimen()
      case .motion: MotionSpecimen()
      case .type: TypeSpecimen()
      case nil: content
      }
    #else
      content
    #endif
  }
}
