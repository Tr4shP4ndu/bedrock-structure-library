import SwiftUI
import WorldKit

@main
struct BuildLibraryApp: App {
    @State private var store = Store()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(store)
                .onOpenURL { store.open($0) }
                .task {
                    #if DEBUG
                    if let path = ProcessInfo.processInfo.environment["OPEN_FILE"] { store.open(URL(filePath: path)) }
                    if let path = ProcessInfo.processInfo.environment["TEST_PACK"] {
                        do {
                            let data = try Data(contentsOf: URL(filePath: path)), s = try Structure(file: data), start = Date.now
                            let size = [s.region.size.x, s.region.size.y, s.region.size.z]
                            let pack = try await Engine.shared.pack([.init(name: "test", title: "Test", folder: "Test", size: size, data: data.base64EncodedString())], version: [1, 1, 1])
                            print("DONE", size, s.blockCount, "blocks", Date.now.timeIntervalSince(start), "seconds", pack.count, "bytes")
                        } catch { print("FAILED", error) }
                    }
                    #endif
                }
        }
    }
}
