// Written by ios/scripts/design-gen. Do not edit.

public extension HapticEvent {
  static let verdictChoice = HapticEvent(name: "verdictChoice", feedback: .selection)
  static let verdictLock = HapticEvent(name: "verdictLock", feedback: .success)
  static let runLogged = HapticEvent(name: "runLogged", feedback: .success)
  static let navigation = HapticEvent(name: "navigation", feedback: .silent)

  /// Every one, in the contract's order.
  static let all: [HapticEvent] = [
    .verdictChoice, .verdictLock, .runLogged, .navigation
  ]
}

/// How the feed keeps itself fresh.
public enum FeedTiming {
  public static let staleMinutes: Double = 5

  public static let contract: [String: Double] = [
    "staleMinutes": staleMinutes
  ]
}

/// Widths for a wide screen. The iPhone app draws one column and reads none.
public enum IPadOnly {
  public enum Breakpoint {
    public static let wide: Double = 720
    public static let desk: Double = 1040

    public static let contract: [String: Double] = [
      "wide": wide, "desk": desk
    ]
  }

  public enum Measure {
    public static let panel: Double = 390
    public static let column: Double = 620
    public static let rail: Double = 122
    public static let aside: Double = 300
    public static let page: Double = 1180

    public static let contract: [String: Double] = [
      "panel": panel, "column": column, "rail": rail, "aside": aside, "page": page
    ]
  }
}
