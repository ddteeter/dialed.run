@testable import DialedDesignCore
import Foundation
import Testing

/// Every generated constant is the contract's value, and every value of the
/// contract has one (DES-05, design 382).
struct ContractTests {
  private let contract: Contract

  init() throws {
    let ios = URL(filePath: #filePath).pathComponents.prefix { $0 != "Packages" }
    let file = URL(filePath: ios.joined(separator: "/")).appending(path: "DesignContract/contract.json")
    contract = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: file))
  }

  @Test func `every type step is the contract's`() {
    let mono = contract.mono.map { ("mono-\($0.key)", $0.value) }
    let steps = contract.type.merging(mono) { step, _ in step }
    #expect(Set(TypeStep.all.map(\.name)) == Set(steps.keys))
    for step in TypeStep.all {
      let ruled = steps[step.name]
      #expect(step.family.rawValue == ruled?.family)
      #expect(step.size == ruled?.size)
      #expect(step.lineHeight == ruled?.lineHeight)
      #expect(step.tracking == ruled?.tracking)
      #expect(step.isUppercase == ruled?.uppercase)
      let scale = contract.dynamicType[step.name]
      #expect(step.relativeTo.rawValue == scale?.relativeTo)
      #expect(step.largest.rawValue == scale?.largest)
    }
    #expect(TypeStep.monoFloor == contract.monoFloor.size)
  }

  @Test func `every weight is the contract's, and what Bold Text makes of it`() {
    #expect(FontWeight.contract == contract.weight.resting)
    let bold = FontFamily.boldText.map { family, map in
      (family.rawValue, Dictionary(uniqueKeysWithValues: map.map { ("\(Int($0.key))", $0.value) }))
    }
    #expect(Dictionary(uniqueKeysWithValues: bold) == contract.weight.boldText)
  }

  @Test func `every size is the contract's`() {
    #expect(Space.contract == contract.space)
    #expect(Height.contract == contract.height)
    #expect(Radius.contract == contract.radius)
    #expect(IPadOnly.Breakpoint.contract == contract.iPadOnly.breakpoint)
    #expect(IPadOnly.Measure.contract == contract.iPadOnly.measure)
    #expect(FeedTiming.contract == contract.feed)
  }

  @Test func `every colour is the contract's on both themes`() {
    #expect(Set(Role.all.map(\.name)) == Set(contract.palette.keys))
    for role in Role.all {
      #expect(hex(role.light) == contract.palette[role.name]?.light, "\(role.name)")
      #expect(hex(role.dark) == contract.palette[role.name]?.dark, "\(role.name)")
    }
    let lift = contract.elevation.lift
    #expect(Shadow.lift.offsetX == lift.offsetX)
    #expect(Shadow.lift.offsetY == lift.offsetY)
    #expect(Shadow.lift.blur == lift.blur)
    #expect(Shadow.lift.opacity == lift.opacity)
    #expect(hex(Shadow.lift.color) == lift.color)
  }

  @Test func `every move is the contract's, in seconds`() {
    let motion = contract.motion
    #expect(MotionDuration.contract == motion.duration.mapValues { $0 / 1000 })
    #expect(MotionTravel.contract == motion.travel)
    #expect(MotionStagger.step == motion.stagger.step / 1000)
    #expect(MotionStagger.maxItems == motion.stagger.maxItems)
    #expect(Curve.contract.mapValues { [$0.startX, $0.startY, $0.endX, $0.endY] } == motion.easing)
    #expect(Breathe.loop.cycle == motion.breathe.duration / 1000)
    #expect(Breathe.loop.highOpacity == motion.breathe.high)
    #expect(Breathe.loop.lowOpacity == motion.breathe.low)
  }

  @Test func `every glyph and haptic is the contract's`() {
    let glyphs = Glyph.all.map { ($0.name, $0.path) }
    #expect(Dictionary(uniqueKeysWithValues: glyphs) == contract.icons.mapValues(\.path))
    let haptics = HapticEvent.all.map { ($0.name, $0.feedback.rawValue) }
    #expect(Dictionary(uniqueKeysWithValues: haptics) == contract.haptics)
  }

  private func hex(_ color: HexColor) -> String {
    "#" + [color.red, color.green, color.blue]
      .map { String(Int(($0 * 255).rounded()) + 0x100, radix: 16).dropFirst() }
      .joined()
  }
}

/// `contract.json`, as far as Swift reads it.
private struct Contract: Decodable {
  struct Step: Decodable {
    let family: String, size: Double, lineHeight: Double, tracking: Double, uppercase: Bool
  }

  struct Scale: Decodable { let relativeTo: String, largest: String }
  struct Weight: Decodable { let resting: [String: Double], boldText: [String: [String: Double]] }
  struct Floor: Decodable { let size: Double }
  struct Pair: Decodable { let light: String, dark: String }
  struct Elevation: Decodable { let lift: Lift }
  struct Stagger: Decodable { let step: Double, maxItems: Int }
  struct Wide: Decodable { let breakpoint: [String: Double], measure: [String: Double] }
  struct Motion: Decodable {
    let duration: [String: Double], easing: [String: [Double]], travel: [String: Double]
    let stagger: Stagger, breathe: Loop
  }

  let type: [String: Step], mono: [String: Step], dynamicType: [String: Scale]
  let weight: Weight, monoFloor: Floor
  let space: [String: Double], height: [String: Double], radius: [String: Double]
  let palette: [String: Pair], elevation: Elevation, motion: Motion
  let icons: [String: Icon], haptics: [String: String], feed: [String: Double], iPadOnly: Wide
}

private struct Lift: Decodable {
  enum CodingKeys: String, CodingKey { case offsetX = "x", offsetY = "y", blur, color, opacity }

  let offsetX: Double, offsetY: Double, blur: Double, color: String, opacity: Double
}

private struct Loop: Decodable {
  enum CodingKeys: String, CodingKey { case duration, high = "from", low = "to" }

  let duration: Double, high: Double, low: Double
}

private struct Icon: Decodable {
  enum CodingKeys: String, CodingKey { case path = "d" }

  let path: String
}
