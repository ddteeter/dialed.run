import DialedPlatform
import SentrySwift

extension Event {
  /// This report as `CrashRules` lets it be sent, or nil to send nothing.
  func scrubbed() -> Event? {
    guard !isPrivate else { return nil }
    clearWhatWeNeverSend()
    context = CrashRules.kept(context ?? [:])
    exceptions?.forEach { $0.clearText() }
    stacks.forEach { $0.keepTheListed() }
    debugMeta?.forEach { $0.codeFile = $0.codeFile.map(CrashRules.imageName) }
    return self
  }

  private var isPrivate: Bool {
    let failing = [exceptionStacks, stacks(of: threads?.filter(\.isFailing))].flatMap(\.self)
    return CrashRules.isPrivate(
      tags: tags ?? [:],
      errorTypes: exceptions?.compactMap(\.type) ?? [],
      failingImages: failing.flatMap(\.frames).compactMap(\.package)
    )
  }

  private var stacks: [SentryStacktrace] {
    [exceptionStacks, stacks(of: threads), [stacktrace].compactMap(\.self)].flatMap(\.self)
  }

  private var exceptionStacks: [SentryStacktrace] {
    exceptions?.compactMap(\.stacktrace) ?? []
  }

  private func stacks(of threads: [SentryThread]?) -> [SentryStacktrace] {
    threads?.compactMap(\.stacktrace) ?? []
  }

  private func clearWhatWeNeverSend() {
    user = nil
    tags = nil
    extra = nil
    breadcrumbs = nil
    request = nil
    message = nil
    transaction = nil
    serverName = nil
    logger = nil
    modules = nil
    fingerprint = nil
  }
}

private extension SentryThread {
  var isFailing: Bool {
    crashed?.boolValue == true || current?.boolValue == true
  }
}

private extension Exception {
  /// An error's text can hold its values. Its domain and code stay, in the
  /// mechanism's `meta`.
  func clearText() {
    value = nil
    mechanism?.desc = nil
    mechanism?.data = nil
  }
}

private extension SentryStacktrace {
  func keepTheListed() {
    registers = [:]
    for frame in frames {
      frame.package = frame.package.map(CrashRules.imageName)
      frame.vars = nil
    }
  }
}
