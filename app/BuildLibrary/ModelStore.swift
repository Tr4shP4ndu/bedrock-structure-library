import SwiftUI
import WorldKit

/// Real block models, made once per kind of block and shared by every 3D view.
@MainActor @Observable
final class ModelStore {
    static let shared = ModelStore()
    enum Status: Equatable { case idle, loading, plain, failed(String) }
    private(set) var status = Status.idle

    struct Result { let shapes: BlockModels; let texture: UIImage; let ids: [Int] }

    @ObservationIgnored private var known: [BlockVariant: Int] = [:]
    @ObservationIgnored private var current: (shapes: BlockModels, texture: UIImage)?
    @ObservationIgnored private var last: Task<Void, Never>?

    /// Returns nil if the models can't be made.
    func models(for kinds: [BlockVariant]) async -> Result? {
        // One at a time, so blocks aren't made twice.
        while let running = last { await running.value; if last == running { last = nil } }
        if Task.isCancelled { return nil }
        // Plain colors are only for now: try to get the textures again.
        if status == .plain || !kinds.allSatisfy({ known[$0] != nil }) {
            let task = Task { await make(kinds) }
            last = task
            await task.value
            if last == task { last = nil }
        }
        guard let current else { return nil }
        let ids = kinds.compactMap { known[$0] }
        return ids.count == kinds.count ? Result(shapes: current.shapes, texture: current.texture, ids: ids) : nil
    }

    private func make(_ kinds: [BlockVariant]) async {
        status = .loading
        // Keeps earlier blocks, so going back and forth is instant, unless there are very many.
        let all = known.count > 1500 ? kinds : Array(Set(known.keys).union(kinds))
        do {
            let (row, near) = await Task.detached { Structure.rowWithNeighbors(of: all) }.value
            let made = try await Engine.shared.models(row, near: near)
            guard made.blocks.count == all.count, let data = Data(base64Encoded: made.texture), let texture = UIImage(data: data) else {
                throw WorldError("The block models could not be read.")
            }
            current = (await Task.detached { BlockModels(numbers: made.blocks) }.value, texture)
            known = Dictionary(uniqueKeysWithValues: all.enumerated().map { ($1, $0) })
            status = made.isPlain ? .plain : .idle
        } catch {
            status = .failed(error.localizedDescription)
        }
    }
}

struct ModelStatus: View {
    private var store: ModelStore { .shared }

    var body: some View {
        Group {
            switch store.status {
            case .idle: EmptyView()
            case .loading: Label { Text("Loading Minecraft textures…") } icon: { ProgressView() }
            case .plain: Text("Showing plain colors. Connect to the internet once to load Minecraft's textures.").multilineTextAlignment(.center)
            case .failed(let reason):
                VStack(spacing: 2) {
                    Text("Showing simple shapes.")
                    Text(reason).foregroundStyle(.secondary).lineLimit(2)
                }
                .multilineTextAlignment(.center)
            }
        }
        .font(.footnote)
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(store.status == .idle ? AnyShapeStyle(.clear) : AnyShapeStyle(.regularMaterial), in: .rect(cornerRadius: 16))
        .padding(12)
    }
}
