import SwiftUI
import UniformTypeIdentifiers
import WorldKit

struct HomeView: View {
    @Environment(Store.self) private var store
    @State private var isImporting = false
    @State private var search = ""
    @State private var toDelete: Build?
    @State private var worldToDelete: SavedWorld?
    @State private var isExporting = false

    private var groups: [(folder: String, builds: [Build])] {
        let shown = store.builds.filter { search.isEmpty || $0.title.localizedCaseInsensitiveContains(search) }
        return Dictionary(grouping: shown, by: \.folder).map { ($0.key, $0.value) }
            .sorted { ($0.0 == "Included" ? 1 : 0, $0.0) < ($1.0 == "Included" ? 1 : 0, $1.0) }
    }

    var body: some View {
        @Bindable var store = store
        NavigationStack(path: $store.path) {
            List {
                if search.isEmpty {
                    Section {
                        ForEach(store.worlds) { world in
                            NavigationLink(value: world) {
                                Label {
                                    LabeledContent(world.name, value: world.bytes.formatted(.byteCount(style: .file)))
                                } icon: { Image(systemName: "globe.europe.africa.fill") }
                            }
                            .swipeActions { Button("Delete", systemImage: "trash") { worldToDelete = world }.tint(.red) }
                            .contextMenu { Button("Delete from App", systemImage: "trash", role: .destructive) { worldToDelete = world } }
                        }
                        Button("Open a World", systemImage: "plus") { isImporting = true }
                    } header: {
                        Text("Worlds")
                    } footer: {
                        Text("In Minecraft, edit a world and choose Export World, then open the file here. Your world in Minecraft is never changed.")
                    }
                }
                ForEach(groups, id: \.folder) { group in
                    Section(group.folder) {
                        ForEach(group.builds) { build in
                            NavigationLink(value: build) { Label(build.title, systemImage: "cube.fill") }
                                .swipeActions {
                                    if !build.isIncluded { Button("Delete", systemImage: "trash") { toDelete = build }.tint(.red) }
                                }
                                .contextMenu {
                                    if !build.isIncluded { Button("Delete", systemImage: "trash", role: .destructive) { toDelete = build } }
                                }
                        }
                    }
                }
            }
            .navigationTitle("Build Library")
            .toolbar {
                Button("Add to Minecraft", systemImage: "square.and.arrow.up.on.square") { isExporting = true }.disabled(store.builds.isEmpty)
            }
            .sheet(isPresented: $isExporting) { ExportView() }
            .searchable(text: $search, prompt: "Search builds")
            .navigationDestination(for: SavedWorld.self) { WorldView(saved: $0) }
            .navigationDestination(for: Build.self) { BuildView(build: $0) }
        }
        .fileImporter(isPresented: $isImporting, allowedContentTypes: [.item]) { result in
            if case .success(let url) = result { store.open(url) }
        }
        .overlay {
            if store.isOpening {
                ProgressView("Opening…").padding(24).background(.regularMaterial, in: .rect(cornerRadius: 16))
            }
        }
        .confirmationDialog("Delete \(toDelete?.title ?? "")?", isPresented: .init { toDelete != nil } set: { if !$0 { toDelete = nil } }, titleVisibility: .visible, presenting: toDelete) { build in
            Button("Delete", role: .destructive) { store.delete(build) }
        }
        .confirmationDialog("Delete \(worldToDelete?.name ?? "") from this app?", isPresented: .init { worldToDelete != nil } set: { if !$0 { worldToDelete = nil } }, titleVisibility: .visible, presenting: worldToDelete) { world in
            Button("Delete", role: .destructive) { store.delete(world) }
        } message: { _ in Text("Your world in Minecraft and the builds you saved are not affected.") }
        .alert("Something went wrong", isPresented: .init { store.error != nil } set: { if !$0 { store.error = nil } }) {} message: { Text(store.error ?? "") }
    }
}

/// One build from the library.
struct BuildView: View {
    let build: Build
    @State private var structure: Structure?
    @State private var error: String?
    @State private var layers = LayerChoice()
    @State private var walker: Walker?
    @State private var focus = 0
    @State private var container: Container?
    @State private var isListing = false

    var body: some View {
        StructureScene(structure: structure, layers: layers.range(height: structure?.region.size.y ?? 1), walker: walker, focus: focus) { position in
            container = structure?.container(at: position)
            return container != nil
        }
            .overlay {
                if let error { ContentUnavailableView("Can't show this build", systemImage: "exclamationmark.triangle", description: Text(error)) }
                else if structure == nil { ProgressView() }
            }
            .overlay(alignment: .top) { ModelStatus() }
            .overlay(alignment: .topTrailing) { if structure != nil { FocusButton(count: $focus) } }
            .overlay(alignment: .bottom) { if let walker { WalkControls(walker: walker) } }
            .safeAreaInset(edge: .bottom) { if let structure { controls(structure) } }
            .navigationTitle(build.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                WalkButton(walker: $walker).disabled(structure == nil)
                Button("Materials", systemImage: "list.bullet.rectangle") { isListing = true }.disabled(structure == nil)
                ShareLink(item: build.url)
            }
            .sheet(item: $container) { container in if let structure { ContainerView(container: container, structure: structure) } }
            .sheet(isPresented: $isListing) { if let structure { MaterialsView(title: build.title, structure: structure) } }
            .task {
                do { structure = try await Task.detached { [url = build.url] in try Structure(file: Data(contentsOf: url)) }.value }
                catch { self.error = error.localizedDescription }
            }
    }

    private func controls(_ structure: Structure) -> some View {
        VStack(spacing: 12) {
            LayerControls(choice: $layers, height: structure.region.size.y)
            Text("\(structure.region.size.label) · \(structure.blockCount.formatted()) \(structure.blockCount == 1 ? "block" : "blocks")").font(.footnote).foregroundStyle(.secondary)
            Text("Tap a chest, hopper or furnace to see inside").font(.footnote).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding()
        .background(.bar)
    }
}

extension Vec {
    var label: String { "\(x) × \(y) × \(z)" }
}
