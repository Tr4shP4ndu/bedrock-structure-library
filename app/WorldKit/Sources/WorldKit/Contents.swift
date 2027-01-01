import Foundation

/// A stack of items inside a container.
public struct StoredItem: Hashable, Sendable {
    /// Without "minecraft:".
    public let id: String
    public let count: Int
    public let slot: Int
    /// The name given with an anvil, which item sorters often rely on.
    public let customName: String?
    /// Whether its kind, amount and name say everything about it. Potions, enchanted gear and full shulker boxes need more than that.
    public let isPlain: Bool
    /// The block it places, if it is one.
    public let block: BlockState?

    init?(_ nbt: NBT, slot: Int) {
        guard let name = nbt["Name"]?.string, !name.isEmpty, let count = nbt["Count"]?.integer, count > 0 else { return nil }
        id = name.replacingOccurrences(of: "minecraft:", with: "")
        self.count = count
        self.slot = nbt["Slot"]?.integer ?? slot
        customName = nbt["tag"]?["display"]?["Name"]?.string
        let extra = nbt["tag"]?.fields ?? []
        isPlain = (nbt["Damage"]?.integer ?? 0) == 0 && extra.allSatisfy {
            $0.name == "RepairCost" || $0.name == "Damage" && $0.value.integer == 0 || $0.name == "display" && $0.value.fields.allSatisfy { $0.name == "Name" }
        }
        block = nbt["Block"].map(BlockState.init)
    }
}

/// A block that holds items. The position is counted from the structure's lowest corner.
public struct Container: Hashable, Sendable, Identifiable {
    public let position: Vec
    /// Without "minecraft:".
    public let block: String
    public let items: [StoredItem]
    /// Slots in the container, and how many to show per row.
    public let slots: Int, columns: Int
    /// The other half of a large chest.
    public let partner: Vec?
    public var id: Vec { position }
}

extension Structure {
    private static let itemFields = ["Item", "item", "book", "RecordItem", "Item1", "Item2", "Item3", "Item4"]
    private static let layouts: [String: (slots: Int, columns: Int)] = [
        "Chest": (27, 9), "Barrel": (27, 9), "ShulkerBox": (27, 9), "Hopper": (5, 5), "Dispenser": (9, 3), "Dropper": (9, 3), "Crafter": (9, 3),
        "Furnace": (3, 3), "BlastFurnace": (3, 3), "Smoker": (3, 3), "BrewingStand": (5, 5), "ChiseledBookshelf": (6, 3), "Shelf": (3, 3),
        "ItemFrame": (1, 1), "GlowItemFrame": (1, 1), "Lectern": (1, 1), "Jukebox": (1, 1), "DecoratedPot": (1, 1), "Campfire": (4, 4),
    ]

    /// Everything that can hold items, including empty ones.
    public func containers() -> [Container] { blockEntities.keys.sorted().compactMap(container(index:)) }

    public func container(at p: Vec) -> Container? {
        let size = region.size
        guard p.x >= 0, p.y >= 0, p.z >= 0, p.x < size.x, p.y < size.y, p.z < size.z else { return nil }
        return container(index: (p.x * size.y + p.y) * size.z + p.z)
    }

    private func container(index i: Int) -> Container? {
        guard i >= 0, i < blocks.count, blocks[i] > 0, let entity = blockEntities[i], let id = entity["id"]?.string, let layout = Self.layouts[id] else { return nil }
        var items = (entity["Items"]?.items ?? []).enumerated().compactMap { StoredItem($1, slot: $0) }
        for (n, field) in Self.itemFields.filter({ entity[$0] != nil }).enumerated() {
            if let item = entity[field].flatMap({ StoredItem($0, slot: n) }) { items.append(item) }
        }
        let size = region.size
        let position = Vec(i / size.z / size.y, i / size.z % size.y, i % size.z)
        var partner: Vec?
        if let x = entity["x"]?.integer, let z = entity["z"]?.integer, let px = entity["pairx"]?.integer, let pz = entity["pairz"]?.integer,
           abs(px - x) + abs(pz - z) == 1 {
            partner = Vec(position.x + px - x, position.y, position.z + pz - z)
        }
        return Container(position: position, block: palette[Int(blocks[i])].name.replacingOccurrences(of: "minecraft:", with: ""),
                         items: items.sorted { $0.slot < $1.slot }, slots: max(layout.slots, (items.map(\.slot).max() ?? 0) + 1), columns: layout.columns, partner: partner)
    }

    /// What the bench puts back into containers, in the order `stock` in stock.js expects. Only containers that the game lets add-ons fill.
    public func stock() -> [Stock] {
        containers().compactMap { box in
            guard let entity = blockEntities[(box.position.x * region.size.y + box.position.y) * region.size.z + box.position.z],
                  let id = entity["id"]?.string, Self.fillable.contains(id), !box.items.isEmpty else { return nil }
            return Stock(position: box.position, items: box.items.filter(\.isPlain), special: box.items.filter { !$0.isPlain }.reduce(0) { $0 + $1.count })
        }
    }
    private static let fillable: Set = ["Chest", "Barrel", "ShulkerBox", "Hopper", "Dispenser", "Dropper", "Crafter", "Furnace", "BlastFurnace", "Smoker", "BrewingStand"]

    /// The same structure with every container emptied.
    public func withoutContents() -> Structure {
        var copy = self
        copy.blockEntities = blockEntities.mapValues { entity in
            guard case .compound(let fields) = entity, let id = entity["id"]?.string, Self.layouts[id] != nil else { return entity }
            return .compound(fields.compactMap {
                if $0.name == "Items" { return .init("Items", .list(type: 10, [])) }
                return Self.itemFields.contains($0.name) ? nil : $0
            })
        }
        return copy
    }

    /// How many of each kind of block there are. Flowing water and lava are left out, since only their sources are placed.
    public func blockCounts() -> [(kind: BlockVariant, count: Int)] {
        let map = variants(withNeighbors: false)
        var counts = [Int](repeating: 0, count: map.kinds.count)
        for list in [map.blocks, map.liquids] { for id in list where id > 0 { counts[Int(id) - 1] += 1 } }
        return zip(map.kinds, counts).filter { kind, _ in
            !["minecraft:water", "minecraft:lava"].contains(kind.state.name) || (kind.state.nbt["states"]?["liquid_depth"]?.integer ?? 0) == 0
        }.map { ($0, $1) }
    }
}

/// One container's items, written as `[x, y, z, [[slot, id, count, name]], special]`.
public struct Stock: Encodable, Sendable {
    let position: Vec, items: [StoredItem]
    /// How many items can't be made again from their name alone.
    let special: Int

    public func encode(to encoder: any Encoder) throws {
        var list = encoder.unkeyedContainer()
        for n in [position.x, position.y, position.z] { try list.encode(n) }
        var rows = list.nestedUnkeyedContainer()
        for item in items {
            var row = rows.nestedUnkeyedContainer()
            try row.encode(item.slot)
            try row.encode(item.id.contains(":") ? item.id : "minecraft:" + item.id)
            try row.encode(item.count)
            if let name = item.customName { try row.encode(name) }
        }
        try list.encode(special)
    }
}

/// "2 × 64 + 5 = 133", or just "5" for less than a stack.
public func stackText(_ count: Int, stack: Int) -> String {
    guard stack > 1, count >= stack else { return count.formatted() }
    let rest = count % stack
    return "\((count / stack).formatted()) × \(stack)\(rest > 0 ? " + \(rest)" : "") = \(count.formatted())"
}

/// How many of an item fit in one slot.
public func stackSize(of id: String) -> Int {
    if id == "bed" || ["_bed", "shulker_box", "cake", "minecart", "boat", "_raft", "_sword", "_axe", "_pickaxe", "_shovel", "_hoe", "_helmet", "_chestplate", "_leggings", "_boots"]
        .contains(where: id.hasSuffix) || id.hasSuffix("_bucket") || ["potion", "splash_potion", "lingering_potion", "enchanted_book", "bow", "crossbow", "shield", "elytra", "saddle", "totem_of_undying"].contains(id)
        || id.hasPrefix("music_disc") { return 1 }
    if id.hasSuffix("sign") || id.hasSuffix("banner") || ["bucket", "egg", "snowball", "ender_pearl", "armor_stand", "honey_bottle", "written_book"].contains(id) { return 16 }
    return 64
}
