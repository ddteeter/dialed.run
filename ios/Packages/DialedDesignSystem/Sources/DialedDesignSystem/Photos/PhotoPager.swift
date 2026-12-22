public import SwiftUI
import DialedDesignCore
import DialedDomain

/// A run's photos, one at a time, turned with a swipe. A press opens the one
/// shown. It is absent with no photos.
public struct PhotoPager: View {
  private let photos: [PhotoItem]
  private let open: (Int) -> Void

  /// `open` is given the photo's place, counted from 0.
  public init(_ photos: [PhotoItem], open: @escaping (Int) -> Void) {
    self.photos = photos
    self.open = open
  }

  public var body: some View {
    if !photos.isEmpty {
      ScrollView(.horizontal) {
        LazyHStack(spacing: Space.step2) {
          ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
            Button { open(index) } label: {
              PhotoSlot(photo, .portrait, place: PhotoPlace(index, of: photos.count))
            }
            .buttonStyle(.plain)
            .containerRelativeFrame(.horizontal)
          }
        }
        .scrollTargetLayout()
      }
      .scrollTargetBehavior(.viewAligned)
      .scrollIndicators(.hidden)
      .accessibilityElement(children: .contain)
      .accessibilityLabel(CopyKey.photo(.all).text)
    }
  }
}
