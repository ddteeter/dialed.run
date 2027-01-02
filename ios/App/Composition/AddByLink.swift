import Closet
import ClosetFeatureUI
import DialedAdapters
import DialedDomain
import DialedOutbox
import Foundation
import Gates
import Media
import MediaFeatureUI
import SwiftUI

/// The models of one add: the form, its photo's step, and the photo that waits
/// for the piece to be saved.
struct AddingPiece {
  let form: AddByLinkModel
  let photos: PhotoQueue
  let step: PhotoStepModel
}

extension CompositionRoot {
  func addingPiece(
    _ adding: ClosetModel.Adding, root: RootModel, photoLanded: @escaping @MainActor () async -> Void
  ) -> AddingPiece {
    let photos = photoQueue(limit: 1, root: root)
    let form = AddByLinkModel(
      key: newKey(), units: adding.units, pieces: adding.pieces, service: services, clock: clock,
      zone: .current, wait: { try await Task.sleep(for: $0) },
      drafts: root.drafts, askGate: { await root.askAgain() },
      photo: AddedPhoto(
        along: { try await photos.sendAlong(to: .piece(id: $0)) },
        alone: { await photos.send(to: .piece(id: $0)) }, landed: photoLanded
      )
    )
    return AddingPiece(form: form, photos: photos, step: photoStep { photo in
      photos.add(photo)
      Task { await form.sendOwed() }
    })
  }
}

/// Add a piece, with its photo. It keeps the first models it is given for as
/// long as it is on screen.
struct AddPieceScreen: View {
  @State private var adding: AddingPiece
  private let photo: ListedPhoto

  init(_ adding: AddingPiece, photo: @escaping ListedPhoto) {
    _adding = State(initialValue: adding)
    self.photo = photo
  }

  var body: some View {
    AddByLinkView(model: adding.form, photo: photo) {
      PiecePhotoField(adding.step, adding.photos, isSending: adding.form.isSending)
    } owedPhoto: {
      OwedPiecePhoto(adding.step, adding.photos) {
        Task { await adding.form.sendOwed() }
      } done: {
        adding.form.leavePhoto()
      }
    }
    .photoStep(adding.step)
  }
}
