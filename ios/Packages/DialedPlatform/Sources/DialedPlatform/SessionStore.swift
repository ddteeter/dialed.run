import Foundation

/// What a request on the runner's behalf carries. It prints as a placeholder,
/// so no log or crash report can hold one.
public struct SessionToken: Equatable, Sendable, CustomStringConvertible, CustomReflectable {
  /// What follows `Bearer` in the `Authorization` header.
  public let bearer: String

  /// Nothing for a blank one.
  public init?(_ bearer: String) {
    if bearer.isEmpty {
      return nil
    }
    self.bearer = bearer
  }

  public var description: String {
    "SessionToken(hidden)"
  }

  public var customMirror: Mirror {
    Mirror(self, children: [:])
  }
}

/// Whether someone is signed in, and how they stopped being.
public enum SessionState: Equatable, Sendable {
  case signedIn
  /// Nobody is, or they signed out here.
  case signedOut
  /// The server ended it: its year is up, or it was ended elsewhere. Sign-in
  /// is shown, and whatever was typed is kept (S-12).
  case expired
}

/// The one holder of the app's session, over the Keychain.
public actor SessionStore {
  /// Each change, for the one screen that swaps the app's root.
  public nonisolated let changes: AsyncStream<SessionState>

  private let keychain: any KeychainStore
  private let announce: AsyncStream<SessionState>.Continuation
  private var held: SessionToken?

  public init(keychain: any KeychainStore) {
    self.keychain = keychain
    (changes, announce) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(1))
  }

  /// The token to send, or nothing when nobody is signed in. Throws when the
  /// Keychain cannot be read yet: ask again, and do not show sign-in.
  public func token() throws -> SessionToken? {
    if let held {
      return held
    }
    held = try keychain.read(.session)
      .flatMap { String(bytes: $0, encoding: .utf8) }
      .flatMap(SessionToken.init)
    return held
  }

  /// Keeps what sign-in answered.
  public func signIn(_ token: SessionToken) throws {
    try keep(token)
    announce.yield(.signedIn)
  }

  /// Forgets the session on this device, and gives the token it had, for
  /// telling the server.
  @discardableResult
  public func signOut() throws -> SessionToken? {
    let ended = try token()
    try forget()
    announce.yield(.signedOut)
    return ended
  }

  /// Keeps a token the server sent in place of `old`, unless someone has
  /// signed out or in since that request left.
  public func replace(_ old: SessionToken, with new: SessionToken) throws {
    guard try token() == old, new != old else { return }
    try keep(new)
  }

  /// The server no longer knows `token`. A late answer about an earlier one
  /// ends nothing.
  public func refused(_ token: SessionToken) throws {
    guard try self.token() == token else { return }
    try forget()
    announce.yield(.expired)
  }

  private func keep(_ token: SessionToken) throws {
    try keychain.write(Data(token.bearer.utf8), to: .session)
    held = token
  }

  private func forget() throws {
    held = nil
    try keychain.remove(.session)
  }
}
