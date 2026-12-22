import SwiftUI
import UIKit

extension View {
  /// Runs `action` when a swipe tries to close the sheet this is in and
  /// `interactiveDismissDisabled` refuses it. iOS says so only to the
  /// presentation's UIKit delegate.
  func onRefusedSwipe(perform action: @escaping () -> Void) -> some View {
    background { RefusedSwipe(action: action).accessibilityHidden(true) }
  }
}

private struct RefusedSwipe: UIViewControllerRepresentable {
  let action: () -> Void

  func makeUIViewController(context _: Context) -> SwipeListener {
    SwipeListener()
  }

  func updateUIViewController(_ listener: SwipeListener, context _: Context) {
    listener.delegate.refused = action
    listener.listen()
  }
}

/// Finds the sheet's presentation once it is on screen, and listens to it.
private final class SwipeListener: UIViewController {
  let delegate = SwipeDelegate()

  override func viewIsAppearing(_ animated: Bool) {
    super.viewIsAppearing(animated)
    listen()
  }

  /// SwiftUI has a delegate there already, which must go on hearing.
  func listen() {
    guard let presentation = sheet?.presentationController,
          presentation.delegate !== delegate else { return }
    delegate.swiftUI = presentation.delegate
    presentation.delegate = delegate
  }

  private var sheet: UIViewController? {
    sequence(first: self as UIViewController, next: \.parent).first { $0.parent == nil }
  }
}

/// Hears a refused swipe, and passes on all that SwiftUI is told of a sheet
/// closing.
private final class SwipeDelegate: NSObject, UIAdaptivePresentationControllerDelegate {
  weak var swiftUI: (any UIAdaptivePresentationControllerDelegate)?
  var refused: () -> Void = {}

  func presentationControllerDidAttemptToDismiss(_ presentation: UIPresentationController) {
    swiftUI?.presentationControllerDidAttemptToDismiss?(presentation)
    refused()
  }

  func presentationControllerShouldDismiss(_ presentation: UIPresentationController) -> Bool {
    swiftUI?.presentationControllerShouldDismiss?(presentation) ?? true
  }

  func presentationControllerWillDismiss(_ presentation: UIPresentationController) {
    swiftUI?.presentationControllerWillDismiss?(presentation)
  }

  func presentationControllerDidDismiss(_ presentation: UIPresentationController) {
    swiftUI?.presentationControllerDidDismiss?(presentation)
  }
}
