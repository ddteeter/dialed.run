import DialedDesignCore
import SwiftUI

extension Font.TextStyle {
  init(_ style: TextStyle) {
    self = switch style {
    case .largeTitle: .largeTitle
    case .title2: .title2
    case .title3: .title3
    case .body: .body
    case .callout: .callout
    case .subheadline: .subheadline
    case .footnote: .footnote
    case .caption: .caption
    case .caption2: .caption2
    }
  }
}

extension DynamicTypeSize {
  init(_ largest: LargestTextSize) {
    self = switch largest {
    case .accessibility2: .accessibility2
    case .accessibility5: .accessibility5
    }
  }
}
