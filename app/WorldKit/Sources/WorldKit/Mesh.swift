import Foundation
import simd

/// Colored triangles for showing a structure in 3D. One unit is one block, starting at the structure's lowest corner.
public struct Mesh: Sendable {
    public var positions: [SIMD3<Float>] = []
    public var colors: [SIMD4<Float>] = []
    /// Only for real block models.
    public var uvs: [SIMD2<Float>] = []
    public var indices: [UInt32] = []

    /// Opaque blocks and see-through blocks, which have to be drawn separately.
    public static func build(_ s: Structure, color: (String) -> SIMD3<Float>) -> (solid: Mesh, clear: Mesh) {
        let looks = s.palette.map { Look($0, color($0.name)) }
        let water = Look.water(color("minecraft:water"))
        let size = s.region.size
        var solid = Mesh(), clear = Mesh()
        var i = 0
        for x in 0..<size.x {
            for y in 0..<size.y {
                for z in 0..<size.z {
                    defer { i += 1 }
                    let id = Int(s.blocks[i])
                    let isWet = s.liquids[i] >= 0
                    if id == 0 && !isWet { continue }
                    for (f, face) in Face.all.enumerated() {
                        let nx = x + face.x, ny = y + face.y, nz = z + face.z
                        var next = 0, nextIsWet = false
                        if nx >= 0, ny >= 0, nz >= 0, nx < size.x, ny < size.y, nz < size.z {
                            let n = (nx * size.y + ny) * size.z + nz
                            next = Int(s.blocks[n])
                            nextIsWet = s.liquids[n] >= 0
                        }
                        if looks[next].hides { continue }
                        let at = SIMD3(Float(x), Float(y), Float(z))
                        if id != 0, !(looks[id].isClear && next == id) {
                            for box in looks[id].boxes {
                                if looks[id].isClear { clear.add(box, f, at, looks[id].color) } else { solid.add(box, f, at, looks[id].color) }
                            }
                        }
                        if isWet, !nextIsWet, !looks[next].isWater { clear.add(water.boxes[0], f, at, water.color) }
                    }
                    // Faces inside the block's own space are never hidden by neighbors.
                    if id != 0, !looks[id].isFull {
                        for (f, face) in Face.all.enumerated() {
                            let nx = x + face.x, ny = y + face.y, nz = z + face.z
                            guard nx >= 0, ny >= 0, nz >= 0, nx < size.x, ny < size.y, nz < size.z,
                                  looks[Int(s.blocks[(nx * size.y + ny) * size.z + nz])].hides else { continue }
                            for box in looks[id].boxes where !box.touches(f) {
                                solid.add(box, f, SIMD3(Float(x), Float(y), Float(z)), looks[id].color)
                            }
                        }
                    }
                }
            }
        }
        return (solid, clear)
    }

    private mutating func add(_ box: Box, _ f: Int, _ at: SIMD3<Float>, _ color: SIMD4<Float>) {
        let face = Face.all[f]
        let start = UInt32(positions.count)
        for c in face.corners {
            positions.append(at + SIMD3(c.x > 0 ? box.max.x : box.min.x, c.y > 0 ? box.max.y : box.min.y, c.z > 0 ? box.max.z : box.min.z))
            colors.append(SIMD4(color.x * face.shade, color.y * face.shade, color.z * face.shade, color.w))
        }
        indices += [start, start + 1, start + 2, start, start + 2, start + 3]
    }
}

private struct Face: Sendable {
    let x: Int, y: Int, z: Int
    /// Fixed light per direction, as in the game.
    let shade: Float
    /// Counterclockwise seen from outside.
    let corners: [SIMD3<Float>]

    static let all = [
        Face(x: 1, y: 0, z: 0, shade: 0.68, corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]),
        Face(x: -1, y: 0, z: 0, shade: 0.68, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]),
        Face(x: 0, y: 1, z: 0, shade: 1, corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]),
        Face(x: 0, y: -1, z: 0, shade: 0.5, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]),
        Face(x: 0, y: 0, z: 1, shade: 0.84, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]),
        Face(x: 0, y: 0, z: -1, shade: 0.84, corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]),
    ]
}

struct Box {
    var min: SIMD3<Float>, max: SIMD3<Float>
    /// Corners in sixteenths of a block.
    init(_ a: SIMD3<Float>, _ b: SIMD3<Float>) { min = a / 16; max = b / 16 }
    static let full = Box([0, 0, 0], [16, 16, 16])

    func touches(_ face: Int) -> Bool {
        switch face {
        case 0: max.x == 1
        case 1: min.x == 0
        case 2: max.y == 1
        case 3: min.y == 0
        case 4: max.z == 1
        default: min.z == 0
        }
    }
}

/// How one block is drawn. Shapes are simplified: this is for recognizing a build, not for copying it by eye.
struct Look {
    var boxes: [Box]
    var color: SIMD4<Float>
    var isClear = false
    var isWater = false
    var isFull: Bool { boxes.count == 1 && boxes[0].min == .zero && boxes[0].max == .one }
    var hides: Bool { isFull && !isClear }

    static func water(_ c: SIMD3<Float>) -> Look {
        Look(boxes: [.full], color: SIMD4(c, 0.55), isClear: true, isWater: true)
    }

    private init(boxes: [Box], color: SIMD4<Float>, isClear: Bool, isWater: Bool) {
        self.boxes = boxes; self.color = color; self.isClear = isClear; self.isWater = isWater
    }

    init(_ state: BlockState, _ rgb: SIMD3<Float>) {
        let name = state.name.replacingOccurrences(of: "minecraft:", with: "")
        func has(_ parts: String...) -> Bool { parts.contains { name.contains($0) } }
        func number(_ key: String) -> Int { state.nbt["states"]?[key]?.integer ?? 0 }
        color = SIMD4(rgb, 1)
        boxes = [.full]
        if state.isAir || has("light_block", "structure_void", "barrier") {
            boxes = []
        } else if ["water", "flowing_water", "bubble_column"].contains(name) {
            self = .water(rgb)
        } else if has("glass_pane", "bars", "fence", "wall_banner", "chain", "end_rod", "lightning_rod", "bamboo") && !has("block", "planks", "mosaic")
            || name.hasSuffix("_wall") {
            boxes = [Box([5, 0, 5], [11, 16, 11])]
        } else if has("glass") || name == "ice" || has("slime", "honey_block") {
            isClear = true
            color.w = 0.45
        } else if has("slab") && !has("double") {
            let isTop = state.nbt["states"]?["minecraft:vertical_half"]?.string == "top" || number("top_slot_bit") == 1
            boxes = [isTop ? Box([0, 8, 0], [16, 16, 16]) : Box([0, 0, 0], [16, 8, 16])]
        } else if has("stairs") {
            let isUpsideDown = number("upside_down_bit") == 1
            let low: Float = isUpsideDown ? 0 : 8
            let step = switch number("weirdo_direction") {
            case 0: Box([8, low, 0], [16, low + 8, 16])
            case 1: Box([0, low, 0], [8, low + 8, 16])
            case 2: Box([0, low, 8], [16, low + 8, 16])
            default: Box([0, low, 0], [16, low + 8, 8])
            }
            boxes = [isUpsideDown ? Box([0, 8, 0], [16, 16, 16]) : Box([0, 0, 0], [16, 8, 16]), step]
        } else if name == "snow_layer" {
            boxes = [Box([0, 0, 0], [16, Float(min(number("height"), 7) + 1) * 2, 16])]
        } else if has("trapdoor") {
            if number("open_bit") == 1 { boxes = [Box([6, 0, 6], [10, 16, 10])] }
            else { boxes = [number("upside_down_bit") == 1 ? Box([0, 13, 0], [16, 16, 16]) : Box([0, 0, 0], [16, 3, 16])] }
        } else if has("carpet", "rail", "redstone_wire", "pressure_plate", "repeater", "comparator", "leaf_litter", "waterlily", "petals", "wildflowers") {
            boxes = [Box([0, 0, 0], [16, 1, 16])]
        } else if name.hasSuffix("door") {
            boxes = [Box([2, 0, 2], [14, 16, 14])]
        } else if name == "bed" || name.hasSuffix("_bed") && !has("rock") {
            boxes = [Box([0, 0, 0], [16, 9, 16])]
        } else if has("chest") && !has("chestplate") {
            boxes = [Box([1, 0, 1], [15, 14, 15])]
        } else if has("torch", "sapling", "flower", "tulip", "dandelion", "poppy", "daisy", "orchid", "allium", "bluet", "lilac", "peony", "rose_bush",
                      "short_grass", "tallgrass", "tall_grass", "fern", "deadbush", "wheat", "carrots", "potatoes", "beetroot", "reeds", "button", "lever",
                      "sign", "banner", "ladder", "vine", "lantern", "candle", "skull", "head", "frame", "tripwire", "seagrass", "kelp", "roots", "sprouts", "bush")
            || ["red_mushroom", "brown_mushroom", "web"].contains(name) {
            if !has("sea_lantern", "flowering_azalea", "piston", "jack") { boxes = [Box([5, 0, 5], [11, 11, 11])] }
        }
    }
}
