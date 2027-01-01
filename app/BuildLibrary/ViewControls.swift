import SwiftUI

/// Which layers of a structure to show.
struct LayerChoice {
    enum Mode: String, CaseIterable { case all = "All", upTo = "Up to Layer", only = "One Layer" }
    var mode = Mode.all
    /// Counted from 0 at the bottom.
    var layer = 0.0

    func range(height: Int) -> ClosedRange<Int>? {
        let layer = min(Int(layer), height - 1)
        return switch mode {
        case .all: nil
        case .upTo: 0...layer
        case .only: layer...layer
        }
    }
}

struct LayerControls: View {
    @Binding var choice: LayerChoice
    let height: Int

    var body: some View {
        if height > 1 {
            Picker("Layers", selection: $choice.mode) { ForEach(LayerChoice.Mode.allCases, id: \.self) { Text($0.rawValue) } }.pickerStyle(.segmented)
            if choice.mode != .all {
                let top = Double(height - 1)
                let layer = Binding { min(choice.layer, top) } set: { choice.layer = $0 }
                HStack(spacing: 12) {
                    Text("\(Int(layer.wrappedValue) + 1) of \(height)").monospacedDigit().accessibilityIdentifier("layer")
                    Slider(value: layer, in: 0...top, step: 1).accessibilityLabel("Layer")
                    Stepper("Layer", value: layer, in: 0...top, step: 1).labelsHidden()
                }
            }
        }
    }
}

struct WalkButton: View {
    @Binding var walker: Walker?

    var body: some View {
        Button(walker == nil ? "Walk Through" : "Stop Walking", systemImage: walker == nil ? "figure.walk" : "rotate.3d") {
            walker = walker == nil ? Walker() : nil
        }
    }
}

/// Brings everything into view. `count` goes to the 3D view, which reacts when it changes.
struct FocusButton: View {
    @Binding var count: Int

    var body: some View {
        Button { count += 1 } label: {
            Image(systemName: "viewfinder").font(.title3.bold()).frame(width: 44, height: 44).background(.regularMaterial, in: .circle)
        }
        .accessibilityLabel("Focus")
        .padding(12)
    }
}
