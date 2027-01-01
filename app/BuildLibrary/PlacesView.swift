import SwiftUI
import WorldKit

/// Every place in the world with blocks, largest first, with a picture of each.
struct PlacesView: View {
    let model: MapModel
    /// Called with the chosen place, or nil for everything.
    let onChoose: (WorldIndex.Place?) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let places = model.places {
                    if places.isEmpty { ContentUnavailableView("No blocks found", systemImage: "square.dashed", description: Text("There is nothing in this dimension yet.")) }
                    else {
                        List {
                            Button("Show Everything", systemImage: "arrow.up.left.and.arrow.down.right") { choose(nil) }
                            Section("\(places.count) \(places.count == 1 ? "place" : "places"), largest first") {
                                ForEach(places) { place in Button { choose(place) } label: { PlaceRow(model: model, place: place) }.tint(.primary) }
                            }
                        }
                    }
                } else { ProgressView("Looking for your places…") }
            }
            .navigationTitle("Places")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }

    private func choose(_ place: WorldIndex.Place?) {
        dismiss()
        onChoose(place)
    }
}

private struct PlaceRow: View {
    let model: MapModel
    let place: WorldIndex.Place
    @State private var picture: CGImage?

    var body: some View {
        HStack(spacing: 14) {
            Group {
                if let picture { Image(decorative: picture, scale: 1).resizable().interpolation(.none) } else { Color(white: 0.1) }
            }
            .frame(width: 64, height: 64)
            .background(Color(white: 0.1))
            .clipShape(.rect(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 3) {
                Text("X \(place.center.x * 16 + 8)  Z \(place.center.z * 16 + 8)").font(.headline).monospacedDigit()
                Text("\(place.width) × \(place.depth) blocks").foregroundStyle(.secondary)
                Text("\(Int(place.closest(x: model.center.x, z: model.center.y).distance)) blocks from here").foregroundStyle(.secondary)
            }
            .font(.subheadline)
        }
        .accessibilityElement(children: .combine)
        .task {
            // At most 16 chunks wide, around the middle.
            let side = min(max(place.width, place.depth) / 16, 16), (world, dimension) = (model.world, model.dimension)
            let isWhole = max(place.width, place.depth) / 16 <= 16
            let corner = isWhole ? ChunkPosition(x: place.min.x / 16 - (side - place.width / 16) / 2, z: place.min.z / 16 - (side - place.depth / 16) / 2)
                : ChunkPosition(x: place.center.x - side / 2, z: place.center.z - side / 2)
            picture = await Task.detached { MapTile.draw(corner, count: side, detail: side > 8 ? 8 : 16, world, dimension) }.value
        }
    }
}
