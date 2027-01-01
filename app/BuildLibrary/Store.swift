import SwiftUI
import WorldKit

/// A structure file in the library.
struct Build: Identifiable, Hashable {
    let url: URL
    let folder: String
    var isIncluded = false
    var id: URL { url }
    var title: String { url.deletingPathExtension().lastPathComponent.replacing(/[-_]+/, with: " ").capitalized }
}

/// A world that was unpacked into the app.
struct SavedWorld: Identifiable, Hashable {
    let folder: URL
    let name: String
    let added: Date
    var bytes = 0
    var id: URL { folder }
}

/// The builds and worlds kept on this iPhone. Builds live in Documents, so they also show up in the Files app.
@MainActor @Observable
final class Store {
    private(set) var builds: [Build] = []
    private(set) var worlds: [SavedWorld] = []
    private(set) var isOpening = false
    var path = NavigationPath()
    var error: String?

    static let defaultFolders = ["Houses", "Farms", "Bridges", "Decoration", "Other"]
    private let library = URL.documentsDirectory
    private let worldsFolder = URL.applicationSupportDirectory.appending(path: "Worlds")
    private let files = FileManager.default

    init() {
        try? files.createDirectory(at: worldsFolder, withIntermediateDirectories: true)
        // Worlds can be large, and the originals are in Minecraft.
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var folder = worldsFolder
        try? folder.setResourceValues(values)
        reload()
    }

    var folders: [String] { Array(Set(builds.filter { !$0.isIncluded }.map(\.folder)).union(Self.defaultFolders)).sorted() }

    func reload() {
        func contents(_ url: URL) -> [URL] {
            (try? files.contentsOfDirectory(at: url, includingPropertiesForKeys: [.creationDateKey], options: .skipsHiddenFiles)) ?? []
        }
        func structures(_ url: URL, _ folder: String, isIncluded: Bool = false) -> [Build] {
            contents(url).filter { $0.pathExtension.lowercased() == "mcstructure" }.map { Build(url: $0, folder: folder, isIncluded: isIncluded) }
        }
        builds = structures(library, "Other") + contents(library).filter(\.hasDirectoryPath).flatMap { structures($0, $0.lastPathComponent) }
        if let included = Bundle.main.url(forResource: "structures", withExtension: nil) {
            builds += structures(included, "Included", isIncluded: true)
        }
        builds.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        worlds = contents(worldsFolder).compactMap { folder in
            guard let name = try? String(contentsOf: folder.appending(path: "name.txt"), encoding: .utf8) else { return nil }
            let bytes = (files.enumerator(at: folder, includingPropertiesForKeys: [.fileSizeKey])?.allObjects as? [URL] ?? [])
                .reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
            return SavedWorld(folder: folder, name: name, added: (try? folder.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast, bytes: bytes)
        }.sorted { $0.added > $1.added }
    }

    /// Opens a world or structure file chosen in Files or sent from another app.
    func open(_ url: URL) {
        guard !isOpening else { return }
        isOpening = true
        Task {
            defer { isOpening = false; reload() }
            let hasAccess = url.startAccessingSecurityScopedResource()
            defer { if hasAccess { url.stopAccessingSecurityScopedResource() } }
            do {
                if url.pathExtension.lowercased() == "mcstructure" {
                    let data = try await Task.detached {
                        let data = try Data(contentsOf: url)
                        guard try Structure(file: data).blockCount > 0 else { throw WorldError("This structure has no blocks in it.") }
                        return data
                    }.value
                    let build = try save(data, name: url.deletingPathExtension().lastPathComponent, folder: "Other")
                    path.append(build)
                } else {
                    let folder = worldsFolder.appending(path: UUID().uuidString)
                    do {
                        let name = try await Task.detached {
                            let world = try World.open(archive: url, unpackingInto: folder)
                            try world.name.write(to: folder.appending(path: "name.txt"), atomically: true, encoding: .utf8)
                            return world.name
                        }.value
                        path.append(SavedWorld(folder: folder, name: name, added: .now))
                    } catch {
                        try? files.removeItem(at: folder)
                        throw error
                    }
                }
            } catch { self.error = error.localizedDescription }
            // Files sent from other apps are copied into an inbox first.
            if url.path.contains("/Documents/Inbox/") || url.path.contains("-Inbox/") { try? files.removeItem(at: url) }
        }
    }

    /// The name used for files and in the game: lowercase letters, numbers and dashes.
    nonisolated static func fileName(_ text: String) -> String {
        let plain = text.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en"))
        return String(plain.lowercased().replacing(/[^a-z0-9]+/, with: "-").prefix(40)).trimmingCharacters(in: ["-"])
    }

    /// The pack needs every name to be different, whatever folder it's in.
    func isTaken(_ name: String) -> Bool {
        let name = Self.fileName(name)
        return builds.contains { Self.fileName($0.url.deletingPathExtension().lastPathComponent) == name }
    }

    @discardableResult
    func save(_ data: Data, name: String, folder: String) throws -> Build {
        let base = Self.fileName(name).isEmpty ? "build" : Self.fileName(name)
        var name = base, n = 2
        while isTaken(name) { name = "\(base)-\(n)"; n += 1 }
        let target = library.appending(path: folder)
        try files.createDirectory(at: target, withIntermediateDirectories: true)
        let url = target.appending(path: "\(name).mcstructure")
        try data.write(to: url, options: .atomic)
        reload()
        return Build(url: url, folder: folder)
    }

    func delete(_ build: Build) {
        do { try files.removeItem(at: build.url) } catch { self.error = error.localizedDescription }
        reload()
    }

    func delete(_ world: SavedWorld) {
        do { try files.removeItem(at: world.folder) } catch { self.error = error.localizedDescription }
        reload()
    }
}
