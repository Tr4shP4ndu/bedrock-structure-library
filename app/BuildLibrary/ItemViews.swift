import SwiftUI
import WorldKit

/// Names and pictures of items, looked up once each.
@MainActor @Observable
final class ItemStore {
    static let shared = ItemStore()
    struct Info { let name: String; let icon: UIImage? }
    private(set) var known: [String: Info] = [:]

    func load(_ items: [StoredItem]) async {
        var names: [String] = [], blocks: [BlockVariant] = [], rows: [Int] = []
        for item in items where known[item.id] == nil && !names.contains(item.id) {
            names.append(item.id)
            rows.append(item.block == nil ? -1 : blocks.count)
            if let block = item.block { blocks.append(BlockVariant(block)) }
        }
        guard !names.isEmpty else { return }
        let made = try? await Engine.shared.items(names, row: blocks.isEmpty ? nil : Structure.row(of: blocks), rows: rows)
        for item in made ?? [] { known[item.id] = Info(name: item.name, icon: item.image) }
    }

    func name(_ item: StoredItem) -> String { known[item.id]?.name ?? item.id.replacing("_", with: " ").capitalized }
}

extension Engine.Item {
    var image: UIImage? { icon.flatMap { Data(base64Encoded: $0) }.flatMap(UIImage.init) }
}

struct ItemIcon: View {
    let image: UIImage?
    var size = 36.0

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().interpolation(image.size.width < 64 ? .none : .high).scaledToFit() }
            else { Image(systemName: "cube").foregroundStyle(.secondary) }
        }
        .frame(width: size, height: size)
    }
}

/// What is inside one container, slot by slot.
struct ContainerView: View {
    let container: Container
    let structure: Structure
    @Environment(\.dismiss) private var dismiss
    private var store: ItemStore { .shared }

    private var halves: [Container] { [container] + [container.partner.flatMap(structure.container(at:))].compactMap { $0 } }

    var body: some View {
        NavigationStack {
            List {
                ForEach(halves) { half in
                    Section(halves.count > 1 ? "Half at \(half.position.x), \(half.position.y), \(half.position.z)" : "Slots") {
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: half.columns), spacing: 4) {
                            ForEach(0..<half.slots, id: \.self) { slot in self.slot(half.items.first { $0.slot == slot }) }
                        }
                        .frame(maxWidth: CGFloat(half.columns) * 52)
                        .frame(maxWidth: .infinity)
                    }
                }
                let items = halves.flatMap(\.items)
                if items.isEmpty {
                    Text("Empty. Builds saved before this version of the app don't include items, so save them again from the world.").foregroundStyle(.secondary)
                } else {
                    Section("Items") {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                            HStack {
                                ItemIcon(image: store.known[item.id]?.icon)
                                VStack(alignment: .leading) {
                                    Text(store.name(item))
                                    if let name = item.customName { Text("Named “\(name)”").font(.caption).foregroundStyle(.secondary) }
                                }
                                Spacer()
                                Text("Slot \(item.slot + 1)").font(.caption).foregroundStyle(.secondary)
                                Text("× \(item.count)").monospacedDigit()
                            }
                        }
                    }
                }
            }
            .navigationTitle(container.block.replacing("_", with: " ").capitalized)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .task { await store.load(halves.flatMap(\.items)) }
        }
        .presentationDetents([.medium, .large])
    }

    private func slot(_ item: StoredItem?) -> some View {
        RoundedRectangle(cornerRadius: 4)
            .fill(Color(.systemGray5))
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let item {
                    GeometryReader { space in
                        ItemIcon(image: store.known[item.id]?.icon, size: space.size.width * 0.8).frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if let item, item.count > 1 {
                    Text("\(item.count)").font(.system(size: 11, weight: .bold)).foregroundStyle(.white).shadow(color: .black, radius: 1).shadow(color: .black, radius: 1).padding(2)
                }
            }
    }
}

/// Everything needed to build a structure by hand.
struct MaterialsView: View {
    let title: String
    let structure: Structure
    @Environment(\.dismiss) private var dismiss
    @State private var needed: [Row]?
    @State private var stored: [Row] = []
    @State private var containers: [Container] = []
    @State private var error: String?
    @State private var opened: Container?

    struct Row: Identifiable {
        let id: String, name: String, count: Int, icon: UIImage?
        var amount: String { stackText(count, stack: stackSize(of: id)) }
    }

    var body: some View {
        NavigationStack {
            List {
                if let needed {
                    Section("Blocks to place") { ForEach(needed, id: \.name, content: row) }
                    if !stored.isEmpty { Section("Items inside containers") { ForEach(stored, content: row) } }
                    if !containers.isEmpty {
                        Section("Containers") {
                            ForEach(containers) { box in
                                Button { opened = box } label: {
                                    LabeledContent(box.block.replacing("_", with: " ").capitalized, value: "\(box.items.reduce(0) { $0 + $1.count }) items at \(box.position.x), \(box.position.y), \(box.position.z)")
                                }
                                .tint(.primary)
                            }
                        }
                    }
                }
            }
            .overlay {
                if let error { ContentUnavailableView("Can't make the list", systemImage: "exclamationmark.triangle", description: Text(error)) }
                else if needed == nil { ProgressView("Counting blocks…") }
            }
            .navigationTitle("Materials")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                if needed != nil { ToolbarItem(placement: .primaryAction) { ShareLink(item: text) } }
            }
            .sheet(item: $opened) { ContainerView(container: $0, structure: structure) }
            .task { await load() }
        }
    }

    private func row(_ row: Row) -> some View {
        HStack(spacing: 12) {
            ItemIcon(image: row.icon)
            Text(row.name)
            Spacer()
            Text(row.amount).monospacedDigit().foregroundStyle(.secondary).multilineTextAlignment(.trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private var text: String {
        func lines(_ rows: [Row]) -> String { rows.map { "\($0.name): \($0.amount)" }.joined(separator: "\n") }
        return "\(title)\n\n\(lines(needed ?? []))" + (stored.isEmpty ? "" : "\n\nInside containers\n\n\(lines(stored))")
    }

    private func load() async {
        do {
            let (kinds, counts, boxes) = await Task.detached { [structure] in
                let counts = structure.blockCounts()
                return (counts.map(\.kind), counts.map(\.count), structure.containers().filter { !$0.items.isEmpty })
            }.value
            let made = try await Engine.shared.materials(Structure.row(of: kinds), counts: counts)
            let items = boxes.flatMap(\.items)
            await ItemStore.shared.load(items)
            containers = boxes
            stored = Dictionary(grouping: items, by: \.id).map { id, group in
                Row(id: id, name: ItemStore.shared.name(group[0]), count: group.reduce(0) { $0 + $1.count }, icon: ItemStore.shared.known[id]?.icon)
            }.sorted { ($1.count, $0.name) < ($0.count, $1.name) }
            needed = made.map { Row(id: $0.id, name: $0.name, count: $0.count, icon: $0.image) }.sorted { ($1.count, $0.name) < ($0.count, $1.name) }
        } catch { self.error = error.localizedDescription }
    }
}
