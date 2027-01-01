import SwiftUI
import WorldKit

struct WorldView: View {
    let saved: SavedWorld
    @State private var model: MapModel?
    @State private var error: String?
    @State private var isDeleting = false
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Group {
            if let model { MapView(model: model, onDelete: { isDeleting = true }) }
            else if let error { ContentUnavailableView("Can't open this world", systemImage: "exclamationmark.triangle", description: Text(error)) }
            else { ProgressView() }
        }
        .navigationTitle(saved.name)
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Delete \(saved.name) from this app?", isPresented: $isDeleting, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                dismiss()
                store.delete(saved)
            }
        } message: { Text("Your world in Minecraft and the builds you saved are not affected.") }
        .task {
            guard model == nil else { return }
            do { model = MapModel(world: try await Task.detached { [folder = saved.folder] in try World(folder: folder) }.value) }
            catch { self.error = error.localizedDescription }
        }
    }
}

/// The world from above, flat or in 3D. Drag to move, pinch to zoom, and drag the box's corners to choose an area.
struct MapView: View {
    @Bindable var model: MapModel
    let onDelete: () -> Void
    @State private var box: MapBox?
    @State private var size = CGSize.zero
    @State private var panStart: CGPoint?
    @State private var zoomStart: (scale: Double, center: CGPoint)?
    @State private var boxStart: MapBox?
    @State private var isGoingTo = false
    @State private var goToX = ""
    @State private var goToZ = ""
    @State private var editing: EditorInput?
    @State private var is3D = false
    @State private var isChoosingPlace = false
    @State private var camera = TerrainCamera()
    @AppStorage("viewDistance") private var distance = ViewDistance.medium

    struct EditorInput: Hashable { let minX, minZ, maxX, maxZ: Int; let dimension: WorldDimension }

    var body: some View {
        Group {
            if is3D { TerrainView(model: model, camera: camera, distance: distance).overlay(alignment: .topTrailing) { compass }.overlay(alignment: .bottom) { ModelStatus() } }
            else { flat }
        }
        .overlay(alignment: .topLeading) { if box == nil { modePicker } }
        .overlay(alignment: .topTrailing) { if box == nil, !is3D { placesButton } }
        .overlay(alignment: .bottom) { if box == nil, model.isLost(in: size) { lostButton } }
        .clipped()
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0; load() }
        .onChange(of: model.center) { load() }
        .onChange(of: model.scale) { load() }
        .onChange(of: is3D) { load() }
        .onChange(of: model.dimension) { box = nil; load() }
        .safeAreaInset(edge: .bottom) { bottomBar }
        .toolbar {
            Menu("Map options", systemImage: "ellipsis.circle") {
                Picker("Dimension", selection: $model.dimension) {
                    Text("Overworld").tag(WorldDimension.overworld)
                    Text("Nether").tag(WorldDimension.nether)
                    Text("The End").tag(WorldDimension.end)
                }
                if is3D {
                    Picker("View Distance", selection: $distance) { ForEach(ViewDistance.allCases, id: \.self) { Text($0.title) } }.pickerStyle(.menu)
                }
                Button("Places", systemImage: "mappin.and.ellipse") { isChoosingPlace = true }
                Button("Go to Coordinates", systemImage: "location") { isGoingTo = true }
                Button("Go to Player", systemImage: "figure.stand") {
                    model.dimension = model.world.start.dimension
                    model.center = CGPoint(x: model.world.start.x, y: model.world.start.z)
                }
                Divider()
                Button("Delete World from App", systemImage: "trash", role: .destructive, action: onDelete)
            }
        }
        .onChange(of: model.places?.count) { load() }
        .sheet(isPresented: $isChoosingPlace) {
            PlacesView(model: model) { place in
                if let place { model.go(to: place, in: size) } else { is3D = false; model.showEverything(in: size) }
            }
        }
        .alert("Go to Coordinates", isPresented: $isGoingTo) {
            TextField("X", text: $goToX).keyboardType(.numbersAndPunctuation)
            TextField("Z", text: $goToZ).keyboardType(.numbersAndPunctuation)
            Button("Go") {
                guard let x = Int(goToX.trimmingCharacters(in: .whitespaces)), let z = Int(goToZ.trimmingCharacters(in: .whitespaces)),
                      abs(x) <= 30_000_000, abs(z) <= 30_000_000 else { return }
                model.center = CGPoint(x: x, y: z)
            }
            Button("Cancel", role: .cancel) {}
        }
        .navigationDestination(item: $editing) { input in
            RegionEditor(world: model.world, dimension: input.dimension, minX: input.minX, minZ: input.minZ, maxX: input.maxX, maxZ: input.maxZ)
        }
    }

    /// The 3D view loads its own parts of the world.
    private func load() { if !is3D { model.load(in: size) } }

    private var flat: some View {
        ZStack {
            Canvas { context, size in
                @MainActor func draw(_ image: Image, _ key: TileKey, blocks: Int) {
                    let a = model.point(x: Double(key.x * blocks), z: Double(key.z * blocks), in: size), side = Double(blocks) * model.scale
                    guard a.x < size.width, a.y < size.height, a.x + side > 0, a.y + side > 0 else { return }
                    // A hair larger, so no seams show between tiles.
                    context.draw(image, in: CGRect(x: a.x, y: a.y, width: side + 0.5, height: side + 0.5))
                }
                for (key, image) in model.overview { draw(image, key, blocks: MapModel.overviewBlocks) }
                // The other kind of tile stands in until the right one is there.
                let isFar = model.scale < MapModel.farScale
                for (key, tile) in model.tiles where key.isFar != isFar { if let tile { draw(tile, key, blocks: key.blocks) } }
                for (key, tile) in model.tiles where key.isFar == isFar { if let tile { draw(tile, key, blocks: key.blocks) } }
                for dot in model.dots(in: size) {
                    let circle = Path(ellipseIn: CGRect(x: dot.point.x - 6, y: dot.point.y - 6, width: 12, height: 12))
                    context.fill(circle, with: .color(.cyan))
                    context.stroke(circle, with: .color(.white), lineWidth: 2)
                }
            }
            .background(Color(white: 0.1))
            .contentShape(.rect)
            .gesture(pan)
            .onTapGesture { spot in
                let near = model.dots(in: size).map { ($0.place, hypot($0.point.x - spot.x, $0.point.y - spot.y)) }.min { $0.1 < $1.1 }
                if let near, near.1 < 30 { model.go(to: near.0, in: size) }
            }
            .accessibilityElement()
            .accessibilityLabel("Map")
            if let box { selection(box) }
        }
        .coordinateSpace(.named("map"))
        .simultaneousGesture(zoom)
    }

    private var modePicker: some View {
        Picker("Map view", selection: $is3D) {
            Text("2D").tag(false)
            Text("3D").tag(true)
        }
        .pickerStyle(.segmented)
        .frame(width: 110)
        .background(.regularMaterial, in: .capsule)
        .padding(12)
    }

    private var placesButton: some View {
        Button { isChoosingPlace = true } label: {
            Image(systemName: "mappin.and.ellipse").font(.title3).frame(width: 44, height: 44).background(.regularMaterial, in: .circle)
        }
        .accessibilityLabel("Places")
        .padding(12)
    }

    private var lostButton: some View {
        Button { model.goToClosest() } label: {
            Label("Nothing here. Go to the closest place", systemImage: "location.viewfinder").font(.footnote.bold())
                .padding(.horizontal, 14).padding(.vertical, 10).background(.regularMaterial, in: .capsule)
        }
        .padding(12)
    }

    /// Points north, and turns the view that way.
    private var compass: some View {
        Button { camera.yaw = 0 } label: {
            Image(systemName: "location.north.fill").font(.title3).rotationEffect(.radians(Double(-camera.yaw)))
                .frame(width: 44, height: 44).background(.regularMaterial, in: .circle)
        }
        .accessibilityLabel("Face north")
        .padding(12)
    }

    private var bottomBar: some View {
        HStack(spacing: 12) {
            if let box {
                Button("Cancel") { self.box = nil }
                Spacer()
                Text("\(box.width) × \(box.depth)").monospacedDigit().accessibilityIdentifier("boxSize")
                Spacer()
                Button("View in 3D") {
                    editing = EditorInput(minX: box.minX, minZ: box.minZ, maxX: box.maxX, maxZ: box.maxZ, dimension: model.dimension)
                }
                .buttonStyle(.borderedProminent)
            } else {
                Text("X \(Int(model.center.x))  Z \(Int(model.center.y))").monospacedDigit().foregroundStyle(.secondary)
                Spacer()
                Button("Select a Build", systemImage: "viewfinder") {
                    is3D = false // the box is chosen on the flat map for now
                    // Starts at a third of the screen, whatever the zoom.
                    let half = min(max(Int(size.width / model.scale / 6), 2), 32)
                    let x = Int(model.center.x), z = Int(model.center.y)
                    box = MapBox(minX: x - half, minZ: z - half, maxX: x + half - 1, maxZ: z + half - 1)
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding()
        .background(.bar)
    }

    private var pan: some Gesture {
        DragGesture(minimumDistance: 3)
            .onChanged { value in
                guard zoomStart == nil else { return }
                let start = panStart ?? model.center
                panStart = start
                model.center = CGPoint(x: start.x - value.translation.width / model.scale, y: start.y - value.translation.height / model.scale)
            }
            .onEnded { _ in panStart = nil }
    }

    private var zoom: some Gesture {
        MagnifyGesture(minimumScaleDelta: 0.02)
            .onChanged { value in
                let start = zoomStart ?? (model.scale, model.center)
                zoomStart = start
                panStart = nil
                let scale = min(max(start.scale * value.magnification, model.smallestScale(in: size)), 24)
                // Keeps the block between the fingers where it is.
                let dx = value.startLocation.x - size.width / 2, dy = value.startLocation.y - size.height / 2
                model.scale = scale
                model.center = CGPoint(x: start.center.x + dx / start.scale - dx / scale, y: start.center.y + dy / start.scale - dy / scale)
            }
            .onEnded { _ in zoomStart = nil }
    }

    @ViewBuilder private func selection(_ box: MapBox) -> some View {
        let a = model.point(x: Double(box.minX), z: Double(box.minZ), in: size)
        let b = model.point(x: Double(box.maxX + 1), z: Double(box.maxZ + 1), in: size)
        Rectangle()
            .fill(.cyan.opacity(0.18))
            .strokeBorder(.white, lineWidth: 2)
            .frame(width: b.x - a.x, height: b.y - a.y)
            .contentShape(.rect)
            .position(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
            .gesture(DragGesture(coordinateSpace: .named("map"))
                .onChanged { value in
                    let start = boxStart ?? box
                    boxStart = start
                    let dx = Int((value.translation.width / model.scale).rounded()), dz = Int((value.translation.height / model.scale).rounded())
                    self.box = MapBox(minX: start.minX + dx, minZ: start.minZ + dz, maxX: start.maxX + dx, maxZ: start.maxZ + dz)
                }
                .onEnded { _ in boxStart = nil })
        ForEach(MapBox.Corner.allCases, id: \.self) { corner in
            let isWest = corner == .northWest || corner == .southWest, isNorth = corner == .northWest || corner == .northEast
            Circle()
                .fill(.cyan)
                .strokeBorder(.white, lineWidth: 3)
                .frame(width: 24, height: 24)
                .padding(12) // easier to grab
                .contentShape(.circle)
                .accessibilityElement()
                .accessibilityLabel("\(isNorth ? "North" : "South")\(isWest ? "west" : "east") corner")
                .position(x: isWest ? a.x : b.x, y: isNorth ? a.y : b.y)
                .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named("map"))
                    .onChanged { value in
                        let start = boxStart ?? box
                        boxStart = start
                        var next = start
                        let dx = Int((value.translation.width / model.scale).rounded()), dz = Int((value.translation.height / model.scale).rounded())
                        next.move(corner, toX: (isWest ? start.minX : start.maxX) + dx, z: (isNorth ? start.minZ : start.maxZ) + dz)
                        self.box = next
                    }
                    .onEnded { _ in boxStart = nil })
        }
    }
}
