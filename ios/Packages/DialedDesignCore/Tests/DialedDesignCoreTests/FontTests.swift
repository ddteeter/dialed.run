import CoreText
@testable import DialedDesignCore
import Foundation
import Testing

/// The fonts the app bundles draw every weight the contract rules (DES-06).
/// It reads the files themselves, so a wrong file under a right name fails.
struct FontTests {
  /// Each bundled font's family and weight, by PostScript name.
  private let bundled: [String: Drawn]
  private let contract: Contract

  private struct Drawn {
    let family: String
    let weight: Int
  }

  init() throws {
    contract = try Contract.read()
    let folder = Contract.ios.appending(path: "App/Resources/Fonts")
    let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
      .filter { $0.pathExtension == "ttf" }
    let fonts = try files.map { file in
      let data = try Data(contentsOf: file) as CFData
      let descriptor = try #require(CTFontManagerCreateFontDescriptorFromData(data))
      let font = CTFontCreateWithFontDescriptor(descriptor, 12, nil)
      let table = try #require(CTFontCopyTable(font, CTFontTableTag(kCTFontTableOS2), []) as Data?)
      let weight = Int(table[4]) << 8 | Int(table[5])
      return (
        CTFontCopyPostScriptName(font) as String,
        Drawn(family: CTFontCopyFamilyName(font) as String, weight: weight)
      )
    }
    bundled = Dictionary(uniqueKeysWithValues: fonts)
  }

  @Test func `every weight is drawn by the file of that weight, with Bold Text off and on`() {
    let names = ["display": "Archivo Black", "text": "Archivo", "mono": "IBM Plex Mono"]
    #expect(Set(FontFamily.all.map(\.name)) == Set(contract.weight.boldText.keys))
    for family in FontFamily.all {
      let weights = contract.weight.boldText[family.name] ?? [:]
      #expect(family.heavier.count == weights.count - 1)
      for (resting, bold) in weights {
        let weight = FontWeight(value: Int(resting) ?? 0)
        for (isBoldText, value) in [(false, weight.value), (true, bold)] {
          let drawn = bundled[family.fontName(weight, isBoldText: isBoldText)]
          #expect(drawn?.family == names[family.name])
          #expect(drawn?.weight == value)
        }
      }
    }
  }

  @Test func `every bundled font is used`() {
    let used = FontFamily.all.flatMap { family in
      ([family.regular] + family.heavier.values).flatMap { [$0.resting, $0.boldText] }
    }
    #expect(Set(used) == Set(bundled.keys))
  }

  @Test func `a weight a family has no cut for is drawn in its regular one`() {
    #expect(FontFamily.display.fontName(.bold, isBoldText: false) == "ArchivoBlack-Regular")
    #expect(FontFamily.mono.fontName(.bold, isBoldText: true) == "IBMPlexMono-Medm")
  }

  @Test func `every weight's name is the contract's`() {
    #expect(FontWeight.contract.mapValues(\.value) == contract.weight.resting)
  }
}
