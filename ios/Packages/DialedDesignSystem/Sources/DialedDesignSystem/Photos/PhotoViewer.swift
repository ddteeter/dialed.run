public import SwiftUI
import DialedDesignCore
import DialedDomain
import UIKit

/// The photos over the whole screen, each at its own ratio (R56·249.1). A swipe
/// turns them, a pinch zooms, and a pull down closes (iOS-2 item 20).
///
/// Show it with `fullScreenCover`. A photo never flies out of its thumbnail.
public struct PhotoViewer<Foot: View>: View {
  @State private var shown: String?
  @State private var isZoomed = false
  private let photos: [PhotoItem]
  private let close: () -> Void
  private let foot: (Int) -> Foot

  /// Opens on the photo at `start`. `foot` is what can be done with the one
  /// shown, given its place counted from 0.
  public init(
    _ photos: [PhotoItem], from start: Int, close: @escaping () -> Void,
    @ViewBuilder foot: @escaping (Int) -> Foot
  ) {
    self.photos = photos
    self.close = close
    self.foot = foot
    let ids = photos.map(\.id)
    _shown = State(initialValue: ids.indices.contains(start) ? ids[start] : ids.first)
  }

  public var body: some View {
    VStack(spacing: 0) {
      head
      pages
      foot(index)
    }
    .ground(.page)
    .accessibilityAction(.escape, close)
  }

  private var index: Int {
    photos.firstIndex { $0.id == shown } ?? 0
  }

  private var head: some View {
    HStack {
      MonoText(Forms(PhotoPlace(index, of: photos.count).words), .extraSmall, in: .muted)
      Spacer()
      IconButton(.close, label: .action(.close), action: close)
        // The icon, not its room for a thumb, lines up with the edge.
        .padding(.trailing, -Space.step3)
    }
    .padding(.horizontal, Space.step5)
    .frame(minHeight: Height.target + Space.step3)
  }

  private var pages: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 0) {
        ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
          WholePhoto(photo, PhotoPlace(index, of: photos.count), isZoomed: $isZoomed)
            .containerRelativeFrame([.horizontal, .vertical])
        }
      }
      .scrollTargetLayout()
    }
    .scrollTargetBehavior(.paging)
    .scrollPosition(id: $shown)
    .scrollIndicators(.hidden)
    .scrollDisabled(isZoomed)
    .background(.role(.tint))
    .simultaneousGesture(pull, isEnabled: !isZoomed)
  }

  private var pull: some Gesture {
    DragGesture().onEnded { drag in
      if PullToClose.closes(across: drag.translation.width, down: drag.translation.height) {
        close()
      }
    }
  }
}

public extension PhotoViewer where Foot == EmptyView {
  init(_ photos: [PhotoItem], from start: Int, close: @escaping () -> Void) {
    self.init(photos, from: start, close: close) { _ in EmptyView() }
  }
}

private struct WholePhoto: View {
  @State private var phase = PhotoPhase.loading
  @Binding private var isZoomed: Bool
  private let photo: PhotoItem
  private let place: PhotoPlace

  init(_ photo: PhotoItem, _ place: PhotoPlace, isZoomed: Binding<Bool>) {
    self.photo = photo
    self.place = place
    _isZoomed = isZoomed
  }

  var body: some View {
    ZStack {
      switch phase {
      case .loading: Color.clear
      case let .shown(image): ZoomingImage(image: image, isZoomed: $isZoomed)
      case .failed: FailedPhoto()
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(phase.isFailed ? place.failed : place.words)
    .accessibilityAddTraits(.isImage)
    // Nothing is said while it loads, so this is how a test knows it has.
    .accessibilityIdentifier("photo.shown", isEnabled: phase.isShown)
    .loading(photo, into: $phase)
  }
}

/// A picture that a pinch zooms, about the fingers, as UIKit does it.
private struct ZoomingImage: UIViewRepresentable {
  let image: UIImage
  @Binding var isZoomed: Bool

  func makeUIView(context _: Context) -> ZoomView {
    ZoomView { isZoomed = $0 }
  }

  func updateUIView(_ view: ZoomView, context _: Context) {
    if view.picture.image !== image {
      view.picture.image = image
      view.setNeedsLayout()
    }
  }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
  let picture = UIImageView()
  private let zoomed: (Bool) -> Void
  private var isZoomed = false

  init(zoomed: @escaping (Bool) -> Void) {
    self.zoomed = zoomed
    super.init(frame: .zero)
    delegate = self
    maximumZoomScale = 4
    contentInsetAdjustmentBehavior = .never
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    addSubview(picture)
    pinchGestureRecognizer?.addTarget(self, action: #selector(tellIfZoomed))
  }

  required init?(coder _: NSCoder) {
    nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if zoomScale == minimumZoomScale {
      picture.frame.size = fitted
      contentSize = fitted
    }
    // Zoomed or not, it is in the middle of any room it does not fill, and
    // only the picture scrolls: the room round it is not part of it.
    picture.frame.origin = CGPoint(
      x: max(0, (bounds.width - picture.frame.width) / 2),
      y: max(0, (bounds.height - picture.frame.height) / 2)
    )
  }

  /// The picture's size when all of it shows, at its own ratio.
  private var fitted: CGSize {
    guard let size = picture.image?.size, size.width > 0, size.height > 0 else { return .zero }
    let scale = min(bounds.width / size.width, bounds.height / size.height)
    return CGSize(width: size.width * scale, height: size.height * scale)
  }

  func viewForZooming(in _: UIScrollView) -> UIView? {
    picture
  }

  func scrollViewDidZoom(_: UIScrollView) {
    tellIfZoomed()
  }

  func scrollViewDidEndZooming(_: UIScrollView, with _: UIView?, atScale _: CGFloat) {
    tellIfZoomed()
  }

  /// The end of a zoom comes after its bounce, which is too late to say so: a
  /// pull made during the bounce would be taken by what was true before it.
  @objc private func tellIfZoomed() {
    let pinch = pinchGestureRecognizer?.state
    let counts = PhotoZoom.counts(
      at: zoomScale, over: minimumZoomScale, before: isZoomed,
      isPinching: pinch == .began || pinch == .changed
    )
    guard counts != isZoomed else { return }
    isZoomed = counts
    zoomed(counts)
  }
}
