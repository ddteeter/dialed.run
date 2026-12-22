/// Why the API refused. `src/lib/contracts/api-v1/problem-table.ts` is the
/// list. This one leaves out the codes of a personal token, which the app does
/// not use, and any it has nothing particular to do about: those, and codes
/// added since this build, read as `other`.
public enum ProblemCode: Hashable, Sendable {
  case invalidRequest
  case authRequired
  case credentialsRefused
  case accountUnavailable
  case termsNotAccepted
  case emailUnconfirmed
  case accountLeaving
  case forbidden
  case notFound
  case methodNotAllowed
  case payloadTooLarge
  case rateLimited
  case internalError
  case upstreamUnavailable
  case other(String)

  static let known: [String: ProblemCode] = [
    "INVALID_REQUEST": .invalidRequest,
    "AUTH_REQUIRED": .authRequired,
    "CREDENTIALS_REFUSED": .credentialsRefused,
    "ACCOUNT_UNAVAILABLE": .accountUnavailable,
    "TERMS_NOT_ACCEPTED": .termsNotAccepted,
    "EMAIL_UNCONFIRMED": .emailUnconfirmed,
    "ACCOUNT_LEAVING": .accountLeaving,
    "FORBIDDEN": .forbidden,
    "NOT_FOUND": .notFound,
    "METHOD_NOT_ALLOWED": .methodNotAllowed,
    "PAYLOAD_TOO_LARGE": .payloadTooLarge,
    "RATE_LIMITED": .rateLimited,
    "INTERNAL": .internalError,
    "UPSTREAM_UNAVAILABLE": .upstreamUnavailable
  ]

  public init(_ name: String) {
    self = Self.known[name] ?? .other(name)
  }
}
