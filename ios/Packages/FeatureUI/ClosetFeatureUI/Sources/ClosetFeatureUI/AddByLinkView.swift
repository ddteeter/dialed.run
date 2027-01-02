public import Closet
public import DialedDesignSystem
public import SwiftUI
import DialedDesignCore
import DialedDomain

/// Add a piece by its link (iOS-2 item 4): full screen, with Close.
public struct AddByLinkView<PhotoField: View, OwedPhoto: View>: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.announcer) private var announcer
  @State private var model: AddByLinkModel
  @State private var isAsking = false
  private let photo: @MainActor (AlreadyThere.Row) -> PhotoItem?
  private let photoField: PhotoField
  private let owedPhoto: OwedPhoto

  /// It keeps the first model it is given for as long as it is on screen.
  /// `photoField` is where the piece's photo is chosen, and `owedPhoto` stands
  /// in place of the form once the piece is saved and its photo is not.
  public init(
    model: AddByLinkModel, photo: @escaping @MainActor (AlreadyThere.Row) -> PhotoItem?,
    @ViewBuilder photoField: () -> PhotoField, @ViewBuilder owedPhoto: () -> OwedPhoto
  ) {
    _model = State(initialValue: model)
    self.photo = photo
    self.photoField = photoField()
    self.owedPhoto = owedPhoto()
  }

  public var body: some View {
    Screen(.addByLink) {
      HStack(alignment: .top, spacing: Space.step3) {
        Heading(Forms(CopyKey.addPiece(.title).text), .screen)
          .frame(maxWidth: .infinity, alignment: .leading)
        IconButton(.close, label: .action(.close), action: close)
          .asksToDiscard(isPresented: $isAsking) {
            model.discard()
            dismiss()
          }
      }
      switch step {
      case .paste: PasteForm(model: model)
      case .form: PieceForm(model: model, photo: photo, photoField: photoField)
      case .photo: owedPhoto
      }
    }
    // Each step starts at its top, wherever the one before was scrolled to.
    .id(step)
    .webPage($model.page) {}
    .onChange(of: model.added) {
      if model.added != nil {
        if let words = model.lastWords {
          announcer.say(words)
        }
        dismiss()
      }
    }
    .holdsDraft(model.closeQuestion, giveUp: model.discard)
  }

  private var step: AddStep {
    if model.owed != nil {
      return .photo
    }
    return model.isFormOpen ? .form : .paste
  }

  private func close() {
    if model.hasWork {
      isAsking = true
    } else {
      dismiss()
    }
  }
}

private enum AddStep {
  case paste, form, photo
}

private struct PasteForm: View {
  @Bindable var model: AddByLinkModel

  var body: some View {
    FormStack(
      $model.paste, ButtonWords(.action(.goOn), working: .addPiece(.working)), .ink,
      submit: submit
    ) { scope in
      FormField(
        .link, in: scope, text: $model.pasted, hint: CopyKey.addPiece(.pasteHint).text,
        notes: FieldNotes(prompt: .addPiece(.linkStart))
      )
      .typesALink()
    }
    WebButton(.addPiece(.byHand), .secondary) { model.page = .addPiece }
    WebLink(.addPiece(.several)) { model.page = .addSeveral }
  }

  private func submit() {
    Task { await model.submitLink() }
  }
}

private struct PieceForm<PhotoField: View>: View {
  @Bindable var model: AddByLinkModel
  let photo: @MainActor (AlreadyThere.Row) -> PhotoItem?
  let photoField: PhotoField

  var body: some View {
    if let miss = model.miss {
      MissNotice(miss)
    }
    FormStack(
      $model.form, ButtonWords(.addPiece(.add), working: .addPiece(.adding)), submit: submit
    ) { scope in
      LinkFields(model: model, scope: scope)
      NameFields(model: model, scope: scope)
      MakingFields(model: model, scope: scope)
      LooksFields(model: model, scope: scope)
      photoField
    }
    .task { await model.waitForPage() }
    AlreadyList(already: model.already, photo: photo)
  }

  private func submit() {
    Task { await model.submit() }
  }
}

/// The page filled nothing. Nothing the runner did failed, so it is no failure
/// band: it has no retry, and takes no focus.
private struct MissNotice: View {
  @Environment(\.announcer) private var announcer
  private let kicker: String?
  private let sentence: String

  init(_ miss: AddByLinkModel.Miss) {
    switch miss {
    case .unread:
      kicker = nil
      sentence = CopyKey.addPiece(.missed).text
    case let .noReads(time):
      kicker = CopyKey.addPiece(.noReads).text
      sentence = CopyKey.addPiece(.noReadsWhy).text.replacing("{at}", with: time)
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      if let kicker {
        MonoText(Forms(kicker), .extraSmall)
      }
      Words(Forms(sentence))
    }
    .padding(Space.step4)
    .frame(maxWidth: .infinity, alignment: .leading)
    .overlay { Rectangle().strokeBorder(.role(.ink)).allowsHitTesting(false) }
    .accessibilityElement(children: .combine)
    .onAppear {
      announcer.say([kicker, sentence].compactMap(\.self).joined(separator: ". "))
    }
  }
}

private struct LinkFields: View {
  let model: AddByLinkModel
  let scope: FormScope<GarmentField>

  var body: some View {
    VStack(alignment: .leading, spacing: Space.step2) {
      FormField(
        .link, in: scope, text: model.binding(.link, \.link),
        notes: FieldNotes(aside: .addPiece(.canBeEmpty))
      )
      .typesALink()
      if model.isReading {
        WorkingMark(.addPiece(.reading))
      }
    }
    ChoiceMenu(
      .category, in: scope, GarmentCategory.allCases.compactMap { category in
        CopyKey.garmentCategory(category.rawValue).map { Choice(category, Forms($0.text)) }
      },
      picked: Binding { model.draft.category } set: { picked in
        if let picked {
          model[.category, \.category] = picked
        }
      },
      none: nil, notes: model.notes(.category)
    )
    // Only where there is a choice: a category with one type asks nothing
    // (D-75).
    if model.draft.category.types.count > 1 {
      ChoiceChips(
        .type, in: scope,
        model.draft.category.types.compactMap { type in
          CopyKey.garmentType(type).map { Choice(type, Forms(garment: $0.text)) }
        },
        picked: model.binding(.type, \.type), notes: model.notes(.type)
      )
    }
  }
}

private struct NameFields: View {
  let model: AddByLinkModel
  let scope: FormScope<GarmentField>

  var body: some View {
    Heading(Forms(CopyKey.addPiece(.whatIsIt).text), .section)
    FormField(
      .brand, in: scope, text: model.binding(.brand, \.brand), notes: model.notes(.brand)
    )
    .typesAName()
    FormField(.name, in: scope, text: model.binding(.name, \.name), notes: model.notes(.name))
      .typesAName()
    ChoiceMenu(
      .gender, in: scope, ProductGender.allCases.map { Choice($0, Forms($0.label)) },
      picked: Binding { model.draft.chosenGender } set: { model[.gender, \.gender] = $0 },
      none: .addPiece(.noGender)
    )
  }
}

/// What it is made of and how, as far as its category has it.
private struct MakingFields: View {
  let model: AddByLinkModel
  let scope: FormScope<GarmentField>

  var body: some View {
    let has = model.draft.category.attributes
    if has.contains(.layer) {
      menu(.layer, \.layer, GarmentLayer.allCases.map { Choice($0, Forms($0.label)) })
    }
    if has.contains(.weight) {
      menu(.weight, \.weight, GarmentWeight.allCases.map { Choice($0, Forms($0.label)) })
    }
    if has.contains(.fabric) {
      menu(.fabric, \.fabric, GarmentFabric.allCases.map { Choice($0, Forms($0.label)) })
    }
    if has.contains(.windResistant) {
      check(.windResistant, \.isWindResistant)
    }
    if has.contains(.waterResistant) {
      check(.waterResistant, \.isWaterResistant)
    }
  }

  private func menu<Value: Hashable>(
    _ field: GarmentField, _ place: WritableKeyPath<GarmentDraft, Value?>,
    _ choices: [Choice<Value>]
  ) -> some View {
    ChoiceMenu(
      field, in: scope, choices, picked: model.binding(field, place), none: .addPiece(.notSet),
      notes: model.notes(field)
    )
  }

  private func check(
    _ field: GarmentField, _ place: WritableKeyPath<GarmentDraft, Bool>
  ) -> some View {
    CheckField(field, in: scope, isOn: model.binding(field, place), notes: model.notes(field))
  }
}

private struct LooksFields: View {
  let model: AddByLinkModel
  let scope: FormScope<GarmentField>

  var body: some View {
    ChoiceChips(
      .visibility, in: scope, GarmentVisibility.allCases.map { Choice($0, Forms($0.label)) },
      picked: model.binding(.visibility, \.visibility)
    )
    ChoiceChips(
      .color, in: scope, GarmentColor.allCases.map { Choice($0, Forms($0.label)) },
      picked: model.binding(.color, \.color), hint: CopyKey.addPiece(.colorHint).text
    )
    if let range = model.draft.estimate?.forms(in: model.units.temperature) {
      HStack(alignment: .firstTextBaseline, spacing: Space.step2) {
        MonoText(Forms(
          shown: CopyKey.addPiece(.estimated).text, said: CopyKey.addPiece(.estimatedSaid).text
        ), .small, in: .muted)
        Bracketed(range, in: .muted)
      }
      .accessibilityElement(children: .combine)
    }
    FormField(.size, in: scope, text: model.binding(.size, \.size)).typesAName()
    FormField(.colorway, in: scope, text: model.binding(.colorway, \.colorway)).typesAName()
  }
}

private struct AlreadyList: View {
  let already: AlreadyThere
  let photo: @MainActor (AlreadyThere.Row) -> PhotoItem?

  var body: some View {
    ListSection(already.title, already.rows, style: .ruled) { row in
      HStack(spacing: Space.step3) {
        if let photo = photo(row) {
          PhotoSlot(photo, .square).frame(width: Space.step12)
        }
        VStack(alignment: .leading, spacing: Space.step1) {
          Words(Forms(garment: row.name))
          MonoText(row.record, .extraSmall, in: .muted)
          ForEach(row.flags, id: \.shown) { flag in Bracketed(flag, .extraSmall) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(.vertical, Space.step3)
      .accessibilityElement(children: .combine)
    } whenEmpty: {
      if let empty = already.empty {
        Words(empty, in: .quiet)
      }
    }
  }
}

private extension AddByLinkModel {
  func binding<Value: Equatable>(
    _ field: GarmentField, _ place: WritableKeyPath<GarmentDraft, Value>
  ) -> Binding<Value> {
    Binding { self[field, place] } set: { self[field, place] = $0 }
  }

  func notes(_ field: GarmentField) -> FieldNotes {
    FieldNotes(
      source: isFromLink(field) ? .addPiece(.fromLink) : nil,
      prompt: isWaiting(field) ? .addPiece(.waiting) : nil
    )
  }
}

private extension Forms {
  init(_ words: AddPieceCopy) {
    self.init(CopyKey.addPiece(words).text)
  }
}

private extension View {
  /// The keyboard for a link, which is never corrected or capitalised.
  func typesALink() -> some View {
    keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
      .textContentType(.URL)
  }

  /// The keyboard for a maker's own words, which are no typing mistakes. A
  /// correction would also count as the runner's change, and take away the
  /// message of a field it reached after a refusal.
  func typesAName() -> some View {
    autocorrectionDisabled()
  }
}
