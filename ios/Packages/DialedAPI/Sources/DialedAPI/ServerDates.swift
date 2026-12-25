import Foundation
import OpenAPIRuntime

/// The API's times. The server writes milliseconds, and the contract allows a
/// time without them, but each of the runtime's own transcoders reads only one
/// of the two.
struct ServerDates: DateTranscoder {
  private static let milliseconds = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

  func encode(_ date: Date) -> String {
    date.formatted(Self.milliseconds)
  }

  func decode(_ sent: String) throws -> Date {
    if let date = try? Self.milliseconds.parse(sent) {
      return date
    }
    return try Date.ISO8601FormatStyle().parse(sent)
  }
}
