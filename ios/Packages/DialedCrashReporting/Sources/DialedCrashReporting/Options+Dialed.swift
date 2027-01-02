import SentrySwift

extension Options {
  /// Crashes, hangs and handled errors, and nothing else (D-261, design 419).
  static func dialed(dsn: String) -> Options {
    let options = Options()
    options.dsn = dsn
    options.beforeSend = { $0.scrubbed() }
    options.sendDefaultPii = false
    options.maxBreadcrumbs = 0
    options.enableMemoryIntrospection = false
    options.enableMetricKit = false
    options.enableAutoSessionTracking = false
    options.turnOffCapture()
    options.turnOffTracing()
    return options
  }

  /// What Sentry would otherwise read from the screen and the network.
  private func turnOffCapture() {
    attachScreenshot = false
    attachViewHierarchy = false
    sessionReplay.sessionSampleRate = 0
    sessionReplay.onErrorSampleRate = 0
    enableSwizzling = false
    enableAutoBreadcrumbTracking = false
    enableNetworkBreadcrumbs = false
    enableCaptureFailedRequests = false
    enableLogs = false
    enableMetrics = false
  }

  private func turnOffTracing() {
    enableAutoPerformanceTracing = false
    enableNetworkTracking = false
    enableFileIOTracing = false
    enableCoreDataTracing = false
    enableUserInteractionTracing = false
    tracePropagationTargets = []
  }
}
