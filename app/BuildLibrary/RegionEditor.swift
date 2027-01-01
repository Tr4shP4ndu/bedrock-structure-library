import SwiftUI
import WorldKit

/// Shows the chosen area in 3D and moves its six sides in or out, by dragging the box or with buttons.
struct RegionEditor: View {
    let world: World
    let dimension: WorldDimension
    let minX: Int, minZ: Int, maxX: Int, maxZ: Int

    @Environment(Store.self) private var store
    @State private var region: Region?
    @State private var structure: Structure?
    @State private var side = Side.top
    @State private var isSaving = false
    @State private var error: String?
    @State private var container: Container?
    @State private var showsBox = true
    @State private var isDragging = false
    @State private var layers = LayerChoice()
    @State private var walker: Walker?
    @State private var focus = 0
    @State private var isListing = false

    private static let limit = Vec(256, 384, 256) // as in config.json
    /// Keeps the largest areas from filling the iPhone's memory.
    private nonisolated static let maxVolume = 1 << 23

    var body: some View {
        StructureScene(
            structure: structure, box: showsBox ? region : nil, side: showsBox ? side : nil,
            layers: showsBox ? nil : layers.range(height: structure?.region.size.y ?? 1), walker: walker, focus: focus,
            onTap: { position in
                container = structure?.container(at: position)
                return container != nil
            },
            onDrag: { drag in
                isDragging = drag != nil
                guard let drag else { return }
                side = drag.side
                region = drag.start.moving(drag.side, by: drag.blocks, limits: limits)
            })
            .overlay {
                if let error { ContentUnavailableView("Can't show this area", systemImage: "exclamationmark.triangle", description: Text(error)) }
                else if structure == nil { ProgressView() }
            }
            .overlay(alignment: .top) { ModelStatus() }
            .overlay(alignment: .topTrailing) { if structure != nil { FocusButton(count: $focus) } }
            .overlay(alignment: .bottom) { if let walker { WalkControls(walker: walker) } }
            .safeAreaInset(edge: .bottom) { controls }
            .navigationTitle("Adjust")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Button(showsBox ? "Hide Box" : "Show Box", systemImage: showsBox ? "eye" : "eye.slash") { showsBox.toggle() }
                WalkButton(walker: $walker).disabled(structure == nil)
                Button("Materials", systemImage: "list.bullet.rectangle") { isListing = true }.disabled((structure?.blockCount ?? 0) == 0)
                Button("Save") { isSaving = true }.disabled((structure?.blockCount ?? 0) == 0 || structure?.region != region)
            }
            .sheet(isPresented: $isListing) { if let structure { MaterialsView(title: "Selected area", structure: structure) } }
            .sheet(item: $container) { container in if let structure { ContainerView(container: container, structure: structure) } }
            .sheet(isPresented: $isSaving) { if let structure { SaveSheet(structure: structure) } }
            .task { if region == nil { await findHeight() } }
            .task(id: region) { await load() }
    }

    private var controls: some View {
        VStack(spacing: 14) {
            if showsBox {
                Picker("Side", selection: $side) { ForEach(Side.allCases) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented)
            } else {
                LayerControls(choice: $layers, height: structure?.region.size.y ?? 1)
            }
            HStack {
                VStack(alignment: .leading) {
                    Text(region?.size.label ?? " ").font(.headline).monospacedDigit().accessibilityIdentifier("size")
                    Text("\(structure?.blockCount.formatted() ?? "0") blocks").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if showsBox { Stepper("Move \(side.rawValue) side") { move(1) } onDecrement: { move(-1) }.labelsHidden() }
            }
            if let size = region?.size, size.x > 64 || size.z > 64 {
                Text("Wider than 64 blocks. Minecraft can load this, but the hologram may be slow.").font(.caption).foregroundStyle(.orange)
            }
            Text(showsBox ? "Drag a square or dot, or use − and + for the \(side.rawValue.lowercased()) side" : "Tap a chest, hopper or furnace to see inside").font(.caption).foregroundStyle(.secondary)
        }
        .padding()
        .background(.bar)
    }

    private var limits: BoxLimits {
        BoxLimits(size: Self.limit, volume: Self.maxVolume, heights: dimension == .overworld ? -64...319 : dimension == .nether ? 0...127 : 0...255)
    }

    /// Moves the chosen side out by `n` blocks, or in if negative.
    private func move(_ n: Int) { region = region?.moving(side, by: n, limits: limits) }

    /// Starts with everything from the lowest ground to the highest block.
    private func findHeight() async {
        let (world, dimension, minX, minZ, maxX, maxZ) = (world, dimension, minX, minZ, maxX, maxZ)
        do {
            region = try await Task.detached {
                var low = Int.max, high = Int.min
                for cx in minX >> 4 ... maxX >> 4 {
                    for cz in minZ >> 4 ... maxZ >> 4 {
                        guard let s = try world.surface(ChunkPosition(x: cx, z: cz), dimension, ceiling: dimension == .nether ? 100 : .max) else { continue }
                        for i in 0..<256 where s.names[i] != nil {
                            let x = cx * 16 + i % 16, z = cz * 16 + i / 16
                            guard x >= minX, x <= maxX, z >= minZ, z <= maxZ else { continue }
                            low = min(low, s.heights[i])
                            high = max(high, s.heights[i])
                        }
                    }
                }
                guard low <= high else { throw WorldError("There are no blocks in this area. Go back and choose another one.") }
                let area = (maxX - minX + 1) * (maxZ - minZ + 1)
                // Keeps the top if the full height would be too much.
                low = max(low, high - Self.maxVolume / area + 1)
                return Region(Vec(minX, low, minZ), Vec(maxX, high, maxZ))
            }.value
        } catch { self.error = error.localizedDescription }
    }

    private func load() async {
        guard let region else { return }
        // Waits a moment, so dragging or holding + or − doesn't rebuild every step.
        if structure != nil { try? await Task.sleep(for: .milliseconds(isDragging ? 200 : 80)) }
        if Task.isCancelled { return }
        let (world, dimension) = (world, dimension)
        do {
            let job = Task.detached { try Structure(world: world, dimension: dimension, region: region) }
            let result = try await withTaskCancellationHandler { try await job.value } onCancel: { job.cancel() }
            if !Task.isCancelled { structure = result }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

struct SaveSheet: View {
    let structure: Structure
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var folder = "Houses"
    @State private var newFolder = ""
    @State private var isSaving = false
    @AppStorage("keepsItems") private var keepsItems = true
    private let new = "New Folder…"

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                } footer: {
                    if store.isTaken(name) { Text("You already have a build with this name, so a number will be added.") }
                }
                Picker("Folder", selection: $folder) { ForEach(store.folders + [new], id: \.self) { Text($0) } }
                if folder == new { TextField("Folder name", text: $newFolder) }
                Section {
                    Toggle("Keep items in containers", isOn: $keepsItems)
                } footer: {
                    Text("Remembers what is in chests, hoppers and furnaces, and in which slot. Anyone you share the file with can see it, along with the text on signs.")
                }
            }
            .navigationTitle("Save Build")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).disabled(isSaving || Store.fileName(name).isEmpty || folder == new && folderName.isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var folderName: String {
        newFolder.replacing(/[\/:\\]/, with: " ").trimmingCharacters(in: CharacterSet.whitespaces.union(["."]))
    }

    private func save() {
        isSaving = true
        Task {
            defer { isSaving = false }
            let data = await Task.detached { [structure, keepsItems] in (keepsItems ? structure : structure.withoutContents()).encoded() }.value
            do {
                let build = try store.save(data, name: name, folder: folder == new ? folderName : folder)
                dismiss()
                store.path = NavigationPath([build])
            } catch {
                dismiss()
                store.error = error.localizedDescription
            }
        }
    }
}
