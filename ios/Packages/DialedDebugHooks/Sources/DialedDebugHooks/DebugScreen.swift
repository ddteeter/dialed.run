#if DEBUG
  public import SwiftUI
  import DialedDesignSystem

  /// The app, or the debug screen a test run asked for in its place.
  public struct DebugScreen<Content: View>: View {
    private let settings: DebugSettings
    private let content: Content

    public init(_ settings: DebugSettings, @ViewBuilder content: () -> Content) {
      self.settings = settings
      self.content = content()
    }

    public var body: some View {
      screen
        .environment(\.signsText, true)
        .environment(\.forcesReducedMotion, settings.isMotionReduced)
    }

    @ViewBuilder private var screen: some View {
      if let defect = settings.stubScenario.flatMap(A11yDefect.init(scenario:)) {
        DefectScreen(defect: defect)
      } else {
        specimen
      }
    }

    @ViewBuilder private var specimen: some View {
      switch settings.specimen {
      case .color: ColorSpecimen()
      case .form: FormSpecimen()
      case .icon: IconSpecimen()
      case .motion: MotionSpecimen()
      case .photos: PhotoSpecimen()
      case .primitives: PrimitiveSpecimen()
      case .sheets: SheetSpecimen()
      case .shell: ShellSpecimen()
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
