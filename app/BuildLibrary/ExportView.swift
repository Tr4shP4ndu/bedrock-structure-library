import SwiftUI
import WorldKit

/// A pack of builds. Making it again replaces the one in Minecraft, because its ID stays the same.
struct BuildsPack: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    /// What was left out, so new builds are included by default.
    var leftOut: Set<String> = ["starter-hut"]

    private static let key = "buildsPacks"
    static func load() -> [BuildsPack] {
        let saved = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([BuildsPack].self, from: $0) } ?? []
        if !saved.isEmpty { return saved }
        // Until now there was one choice, for everything.
        let before = UserDefaults.standard.string(forKey: "leftOut").map { Set($0.split(separator: "/").map(String.init)) }
        return [BuildsPack(name: "My Builds", leftOut: before ?? ["starter-hut"])]
    }
    static func save(_ packs: [BuildsPack]) {
        if let data = try? JSONEncoder().encode(packs) { UserDefaults.standard.set(data, forKey: key) }
    }
}

/// Makes packs with the chosen builds, and the Structure Bench that shows them.
struct ExportView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var packs = BuildsPack.load()
    @AppStorage("chosenPack") private var chosenPack = ""
    @State private var isNaming = false
    @State private var newName = ""
    @State private var isDeleting = false
    @State private var bench: URL?
    #if DEVTOOLS
    @AppStorage("allInOne") private var isAllInOne = false
    #else
    private let isAllInOne = false
    #endif
    @State private var isMakingBench = false
    @State private var details: [URL: Detail] = [:]
    @State private var isMaking = false
    @State private var pack: URL?
    @State private var version = ""
    @State private var error: String?

    private let maxBuilds = 40 // the same as in config.json
    /// Our own guess until this has been tried on more phones.
    private static let manyBlocks = 20_000

    struct Detail: Sendable { let size: Vec; let blocks: Int }

    private var index: Int { packs.firstIndex { $0.id.uuidString == chosenPack } ?? 0 }
    private var leftOut: Set<String> { packs[index].leftOut }
    private func key(_ build: Build) -> String { build.url.deletingPathExtension().lastPathComponent }
    private func isChosen(_ build: Build) -> Bool { !leftOut.contains(key(build)) }
    private var chosen: [Build] { store.builds.filter(isChosen) }
    private func choose(_ build: Build, _ isOn: Bool) {
        if isOn { packs[index].leftOut.remove(key(build)) } else { packs[index].leftOut.insert(key(build)) }
        pack = nil
    }
    private func addPack() {
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let new = BuildsPack(name: String(name.prefix(40)), leftOut: Set(store.builds.map(key)))
        packs.append(new)
        chosenPack = new.id.uuidString
    }
    private func deletePack() {
        packs.remove(at: index)
        chosenPack = packs[0].id.uuidString
    }
    private var totalBlocks: Int { chosen.reduce(0) { $0 + (details[$1.url]?.blocks ?? 0) } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if let bench {
                        ShareLink(item: bench) { Label("Open the Bench in Minecraft", systemImage: "square.and.arrow.up") }
                    } else {
                        Button { Task { await makeBench() } } label: {
                            HStack {
                                Label(isMakingBench ? "Making the Bench…" : "Get the Structure Bench", systemImage: "hammer")
                                if isMakingBench { Spacer(); ProgressView() }
                            }
                        }
                    }
                } header: {
                    Text("1. The bench, only once")
                } footer: {
                    Text("The Structure Bench shows your builds as holograms, with storage and a materials board, and can build them for you. Get it again after the app was updated. It turns off achievements in worlds that use it.")
                }
                Section {
                    Picker("Pack", selection: $chosenPack) {
                        ForEach(packs) { Text($0.name).tag($0.id.uuidString) }
                    }
                    Button("New Pack", systemImage: "plus") { newName = ""; isNaming = true }
                    if packs.count > 1 {
                        Button("Delete This Pack", systemImage: "trash", role: .destructive) { isDeleting = true }
                    }
                } header: {
                    Text("2. Your builds")
                } footer: {
                    Text("Turn on both the bench and this pack in your world. Making the same pack again replaces it in Minecraft, and you can use several packs together.")
                }
                #if DEVTOOLS
                Section {
                    Toggle("Everything in one", isOn: $isAllInOne)
                } header: {
                    Text("For testing")
                } footer: {
                    Text("Puts the builds chosen below inside the Structure Bench, so there is only one add-on. Turn off your builds packs in that world, or their builds show twice.")
                }
                #endif
                ForEach(Dictionary(grouping: store.builds, by: \.folder).sorted { $0.key < $1.key }, id: \.key) { folder, builds in
                    Section(folder) {
                        ForEach(builds) { build in
                            Toggle(isOn: .init { isChosen(build) } set: { choose(build, $0) }) {
                                VStack(alignment: .leading) {
                                    Text(build.title)
                                    if let detail = details[build.url] {
                                        Text("\(detail.size.label) · \(detail.blocks.formatted()) blocks").font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .disabled(isMaking || isMakingBench)
            .onChange(of: isAllInOne) { pack = nil }
            .safeAreaInset(edge: .bottom) { bottomBar }
            .navigationTitle("Add to Minecraft")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .alert("Couldn't make the pack", isPresented: .init { error != nil } set: { if !$0 { error = nil } }) {} message: { Text(error ?? "") }
            .alert("New Pack", isPresented: $isNaming) {
                TextField("Name", text: $newName)
                Button("Add") { addPack() }
                Button("Cancel", role: .cancel) {}
            } message: { Text("For example Farms, or Castle.") }
            .confirmationDialog("Delete the pack \(packs[index].name)?", isPresented: $isDeleting, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { deletePack() }
            } message: { Text("Your builds stay in the app, and the pack stays in Minecraft. It can't be updated from here anymore.") }
            .task {
                if !packs.contains(where: { $0.id.uuidString == chosenPack }) { chosenPack = packs[0].id.uuidString }
                BuildsPack.save(packs) // so the first pack keeps its ID
                await loadDetails()
            }
            .onChange(of: packs) { BuildsPack.save(packs) }
            .onChange(of: chosenPack) { pack = nil }
        }
        .interactiveDismissDisabled(isMaking || isMakingBench)
    }

    private var bottomBar: some View {
        VStack(spacing: 10) {
            if chosen.count > maxBuilds {
                Text("A pack can hold \(maxBuilds) builds. Turn off \(chosen.count - maxBuilds) more.").font(.footnote).foregroundStyle(.orange)
            } else if totalBlocks > Self.manyBlocks {
                Text("\(totalBlocks.formatted()) blocks is a lot. This may take a while, and holograms may be slow.").font(.footnote).foregroundStyle(.orange)
            }
            if let pack {
                ShareLink(item: pack) { Label("Open in Minecraft", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                Text("Choose Minecraft in the list that opens. This is version \(version).").font(.footnote).foregroundStyle(.secondary)
            } else {
                Button { Task { await make() } } label: {
                    HStack {
                        if isMaking { ProgressView() }
                        Text(isMaking ? "Making the Pack…" : "Make \(isAllInOne ? "Bench" : packs[index].name) with \(chosen.count) \(chosen.count == 1 ? "Build" : "Builds")")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(isMaking || isMakingBench || chosen.isEmpty || chosen.count > maxBuilds)
            }
        }
        .controlSize(.large)
        .padding()
        .background(.bar)
    }

    private func loadDetails() async {
        for build in store.builds where details[build.url] == nil {
            let url = build.url
            details[url] = await Task.detached {
                (try? Structure(file: Data(contentsOf: url))).map { Detail(size: $0.region.size, blocks: $0.blockCount) }
            }.value
        }
    }

    private func make() async {
        isMaking = true
        defer { isMaking = false }
        let chosenPack = packs[index]
        do {
            (pack, version) = isAllInOne
                ? try await write(chosen, to: "Structure Bench")
                : try await write(chosen, to: chosenPack.name, as: .init(uuid: chosenPack.id.uuidString, title: chosenPack.name))
        } catch { self.error = error.localizedDescription }
    }

    private func makeBench() async {
        isMakingBench = true
        defer { isMakingBench = false }
        do { bench = try await write(store.builds.filter(\.isIncluded), to: "Structure Bench").url } catch { self.error = error.localizedDescription }
    }

    /// Makes a pack and keeps it in a file to share.
    private func write(_ chosen: [Build], to title: String, as id: Engine.PackID? = nil) async throws -> (url: URL, version: String) {
        UIApplication.shared.isIdleTimerDisabled = true
        defer { UIApplication.shared.isIdleTimerDisabled = false }
        let builds = chosen.map { (url: $0.url, title: $0.title, folder: $0.folder) }
        let input = try await Task.detached {
            var names: Set<String> = []
            return try builds.map { build in
                var data = try Data(contentsOf: build.url)
                guard let structure = try? Structure(file: data), structure.blockCount > 0 else {
                    throw WorldError("\(build.title) is empty or damaged. Turn it off, or delete it from your library.")
                }
                // The bench fills containers itself, for the items' price. Left inside the structure, they could be copied for free.
                let stock = structure.stock()
                if structure.containers().contains(where: { !$0.items.isEmpty }) { data = structure.withoutContents().encoded() }
                let size = structure.region.size
                let base = Store.fileName(build.url.deletingPathExtension().lastPathComponent)
                var name = base.isEmpty ? "build" : base, n = 2
                while !names.insert(name).inserted { name = "\(base)-\(n)"; n += 1 }
                return Engine.PackInput(name: name, title: build.title, folder: build.folder, size: [size.x, size.y, size.z], data: data.base64EncodedString(), stock: stock)
            }
        }.value
        let version = packVersion(at: .now)
        let data = try await Engine.shared.pack(input, version: version, as: id)
        let file = title.replacing(/[\/:\\]/, with: "-")
        let url = URL.temporaryDirectory.appending(path: "\(file).mcaddon")
        try data.write(to: url, options: .atomic)
        #if DEBUG
        if let copy = ProcessInfo.processInfo.environment["COPY_PACK_TO"] { try data.write(to: URL(filePath: copy)) }
        #endif
        return (url, version.map(String.init).joined(separator: "."))
    }
}
