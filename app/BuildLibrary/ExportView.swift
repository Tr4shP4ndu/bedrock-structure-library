import SwiftUI
import WorldKit

/// Makes a pack with the chosen builds inside: the Structure Bench add-on.
struct ExportView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    /// Remembers what was left out, so new builds are included by default.
    @AppStorage("leftOut") private var leftOutText = "starter-hut"
    @State private var details: [URL: Detail] = [:]
    @State private var isMaking = false
    @State private var pack: URL?
    @State private var version = ""
    @State private var error: String?

    private let maxBuilds = 40 // the same as in config.json
    /// Our own guess until this has been tried on more phones.
    private static let manyBlocks = 20_000

    struct Detail: Sendable { let size: Vec; let blocks: Int }

    private var leftOut: Set<String> { Set(leftOutText.split(separator: "/").map(String.init)) }
    private func key(_ build: Build) -> String { build.url.deletingPathExtension().lastPathComponent }
    private func isChosen(_ build: Build) -> Bool { !leftOut.contains(key(build)) }
    private var chosen: [Build] { store.builds.filter(isChosen) }
    private func choose(_ build: Build, _ isOn: Bool) {
        var names = leftOut
        if isOn { names.remove(key(build)) } else { names.insert(key(build)) }
        leftOutText = names.sorted().joined(separator: "/")
        pack = nil
    }
    private var totalBlocks: Int { chosen.reduce(0) { $0 + (details[$1.url]?.blocks ?? 0) } }

    var body: some View {
        NavigationStack {
            List {
                Section {} footer: {
                    Text("The Structure Bench shows your builds as holograms, with storage and a materials board, and can build them for you. It turns off achievements in worlds that use it.")
                }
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
                Section {} footer: {
                    Text("Each new pack replaces the last one in Minecraft.")
                }
            }
            .disabled(isMaking)
            .safeAreaInset(edge: .bottom) { bottomBar }
            .navigationTitle("Add to Minecraft")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .alert("Couldn't make the pack", isPresented: .init { error != nil } set: { if !$0 { error = nil } }) {} message: { Text(error ?? "") }
            .task { await loadDetails() }
        }
        .interactiveDismissDisabled(isMaking)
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
                        Text(isMaking ? "Making the Pack…" : "Make Pack with \(chosen.count) \(chosen.count == 1 ? "Build" : "Builds")")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(isMaking || chosen.isEmpty || chosen.count > maxBuilds)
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
        UIApplication.shared.isIdleTimerDisabled = true
        defer {
            isMaking = false
            UIApplication.shared.isIdleTimerDisabled = false
        }
        do {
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
            let data = try await Engine.shared.pack(input, version: version)
            let url = URL.temporaryDirectory.appending(path: "Structure Bench.mcaddon")
            try data.write(to: url, options: .atomic)
            self.version = version.map(String.init).joined(separator: ".")
            pack = url
            #if DEBUG
            if let copy = ProcessInfo.processInfo.environment["COPY_PACK_TO"] { try data.write(to: URL(filePath: copy)) }
            #endif
        } catch { self.error = error.localizedDescription }
    }
}
