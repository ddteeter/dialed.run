public import DialedDomain

/// What the app asks at launch (design 378).
public extension DialedClient {
  /// What stands in front of the app. A gate this build does not know counts
  /// as open (design 415): it has no words for it, and the server still
  /// refuses what the gate forbids.
  func accountGate() async throws -> AccountGate {
    try await answered {
      let sent = try await api.accountGate().ok.body.json
      return switch sent.gate.value1 {
      case .leaving: .leaving
      case .needsTerms: .needsTerms
      case .renamed: .renamed
      case .needsHandle: .needsHandle
      case .hasHandle, nil: .open
      }
    }
  }

  /// The oldest version of the app the server still answers, where it names
  /// one. It is asked with nobody signed in too.
  func oldestVersion() async throws -> String? {
    try await answered { try await api.meta().ok.body.json.minimumAppVersion }
  }

  /// Whether the runner has yet to finish onboarding.
  func needsOnboarding() async throws -> Bool {
    try await answered { try await api.accountOnboarding().ok.body.json.required }
  }

  /// The units the runner reads in. One this build does not know is a failure:
  /// a distance in the wrong unit is worse than none.
  func units() async throws -> Units {
    try await answered {
      let sent = try await api.accountPreferences().ok.body.json.units
      return try Units(
        temperature: Self.known(sent.temperature.value1.flatMap { TempUnit(rawValue: $0.rawValue) }),
        distance: Self.known(sent.distance.value1.flatMap { DistanceUnit(rawValue: $0.rawValue) })
      )
    }
  }

  /// A word of a list the server may add to, once it is one this build has.
  private static func known<Word>(_ word: Word?) throws -> Word {
    guard let word else { throw APIFailure.unreadable(status: 200) }
    return word
  }
}
