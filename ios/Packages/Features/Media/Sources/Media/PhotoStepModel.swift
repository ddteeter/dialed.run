public import DialedPlatform
public import Observation

/// Getting one photo from the runner: the camera or the library, then "Check
/// the blur". A form has one, and is handed each photo the runner uses.
@MainActor
@Observable
public final class PhotoStepModel {
  /// The library is open.
  public var isPicking = false
  /// Take Photo was chosen, and the app may not use the camera.
  public var isCameraOff = false
  /// The photo being checked. Setting it to nothing drops the photo.
  public var check: BlurCheckModel?
  private let tools: PhotoTools
  private let camera: any Camera
  private let preference: any BlurPreference
  private let use: @MainActor (BlurredPhoto) -> Void

  public init(
    tools: PhotoTools, camera: any Camera, preference: any BlurPreference,
    use: @escaping @MainActor (BlurredPhoto) -> Void
  ) {
    self.tools = tools
    self.camera = camera
    self.preference = preference
    self.use = use
  }

  /// Whether to offer the camera. The library is always there.
  public var hasCamera: Bool {
    camera.isPresent
  }

  public func takePhoto() async {
    switch await tools.privately({ await camera.takePhoto() }) {
    case let .taken(photo): picked { photo }
    case .closed: break
    case .off: isCameraOff = true
    }
  }

  public func chooseFromLibrary() {
    isPicking = true
  }

  /// A photo was chosen. It is read once its sheet is up, since the library
  /// may have to fetch it.
  public func picked(_ load: @escaping OriginalLoad) {
    check = BlurCheckModel(tools: tools, preference: preference, load: load)
  }

  /// Use this photo was pressed. The sheet stays where there is none to use.
  public func usePhoto() async {
    guard let checked = check, let photo = await checked.finished(), check === checked else { return }
    check = nil
    use(photo)
  }
}
