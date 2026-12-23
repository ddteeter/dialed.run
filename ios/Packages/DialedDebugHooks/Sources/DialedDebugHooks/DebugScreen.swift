#if DEBUG
  public import SwiftUI

  /// The app, or the specimen a test run asked for in its place.
  public struct DebugScreen<Content: View>: View {
    private let settings: DebugSettings
    private let content: Content

    public init(_ settings: DebugSettings, @ViewBuilder content: () -> Content) {
      self.settings = settings
      self.content = content()
    }

    public var body: some View {
      switch settings.specimen {
      case .color: ColorSpecimen()
      case .icon: IconSpecimen()
      case .motion: MotionSpecimen()
      case .type: TypeSpecimen()
      case nil: content
      }
    }
  }
#else
  public import SwiftUI

  /// The app.
  public struct DebugScreen<Content: View>: View {
    private let content: Content

    public init(_: DebugSettings, @ViewBuilder content: () -> Content) {
      self.content = content()
    }

    public var body: some View {
      content
    }
  }
#endif
