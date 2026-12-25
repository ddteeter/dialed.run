import DialedDesignCore
import SwiftUI
import UIKit

extension View {
  /// Runs `action` when a swipe tries to close the sheet this is in and
  /// `interactiveDismissDisabled` refuses it. iOS says so only to the
  /// presentation's UIKit delegate, and only after a drag of over 120 points or
  /// so. A short sheet at the foot of the screen has no room for one, so its
  /// drags are watched as well.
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
    listener.watch.refused = action
    listener.listen()
  }
}

/// Finds the sheet's presentation once it is on screen, and listens to it.
private final class SwipeListener: UIViewController {
  let delegate = SwipeDelegate()
  let watch = DragWatch()

  override func viewIsAppearing(_ animated: Bool) {
    super.viewIsAppearing(animated)
    listen()
  }

  /// SwiftUI has a delegate there already, which must go on hearing.
  func listen() {
    guard let sheet else { return }
    watch.follow(sheet)
    guard let presentation = sheet.presentationController,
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

/// Watches the drags on a sheet beside iOS's own recognizers, and takes none of
/// them away.
private final class DragWatch: NSObject, UIGestureRecognizerDelegate {
  var refused: () -> Void = {}
  private weak var sheet: UIViewController?
  private var start: CGFloat = 0
  private var isLowest = false
  private lazy var pan: UIPanGestureRecognizer = {
    let pan = UIPanGestureRecognizer(target: self, action: #selector(dragged))
    pan.cancelsTouchesInView = false
    pan.delegate = self
    return pan
  }()

  func follow(_ sheet: UIViewController) {
    guard self.sheet !== sheet else { return }
    self.sheet = sheet
    sheet.view.addGestureRecognizer(pan)
  }

  func gestureRecognizer(
    _: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer
  ) -> Bool {
    true
  }

  @objc private func dragged() {
    guard let sheet, let view = sheet.view else { return }
    switch pan.state {
    case .began:
      start = top(of: view)
      // From full height, a drag down goes to half before it closes.
      isLowest = sheet.sheetPresentationController?.selectedDetentIdentifier != .large
    case .ended where isLowest && sheet.isModalInPresentation:
      let swipe = SheetSwipe(
        travel: pan.translation(in: view.window).y, speed: pan.velocity(in: view.window).y,
        sink: top(of: view) - start
      )
      if swipe.closes(height: view.bounds.height) {
        refused()
      }
    default:
      break
    }
  }

  /// Where the sheet is drawn, which is not yet where it is laid out.
  private func top(of view: UIView) -> CGFloat {
    guard let drawn = view.layer.presentation(), let window = view.window else { return 0 }
    return drawn.convert(drawn.bounds, to: window.layer.presentation()).minY
  }
}
