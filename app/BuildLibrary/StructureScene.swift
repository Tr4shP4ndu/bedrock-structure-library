import SceneKit
import SwiftUI
import WorldKit

/// A structure in 3D. Drag to turn it, pinch to zoom, and drag with two fingers to move.
struct StructureScene: UIViewRepresentable {
    let structure: Structure?
    /// The area to draw a box around, with handles to resize it.
    var box: Region?
    /// The side of the box to highlight.
    var side: Side?
    /// Only these layers are drawn, if set.
    var layers: ClosedRange<Int>?
    /// Set to walk through the build instead of turning it.
    var walker: Walker?
    /// Change this to bring the whole box, or the whole structure, into view.
    var focus = 0
    /// Called with the block that was tapped, counted from the structure's lowest corner. Returns whether it did something.
    var onTap: ((Vec) -> Bool)?
    /// Called while a handle is dragged, with the box as it was at first, the side, and how many blocks out it should be. Ends with nil.
    var onDrag: ((BoxDrag?) -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SceneContainer {
        let container = SceneContainer(), view = container.scene
        view.scene = context.coordinator.scene
        view.backgroundColor = UIColor(white: 0.12, alpha: 1)
        view.antialiasingMode = .multisampling4X
        view.allowsCameraControl = true
        view.pointOfView = context.coordinator.camera
        view.defaultCameraController.interactionMode = .orbitTurntable
        view.defaultCameraController.maximumVerticalAngle = 89
        view.defaultCameraController.minimumVerticalAngle = -89
        view.accessibilityLabel = "3D view"
        view.isAccessibilityElement = true
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        tap.cancelsTouchesInView = false
        view.addGestureRecognizer(tap)
        return container
    }

    func updateUIView(_ container: SceneContainer, context: Context) {
        let view = container.scene
        context.coordinator.show(structure, layers, in: view)
        if let structure { context.coordinator.follow(box ?? structure.region, focus, in: container) }
        context.coordinator.updateBox(structure == nil ? nil : box, side)
        container.handles.show(structure == nil ? nil : box, origin: context.coordinator.origin, side: side)
        container.handles.onDrag = onDrag
        context.coordinator.walk(walker, in: view)
        context.coordinator.onTap = onTap
    }

    static func dismantleUIView(_ container: SceneContainer, coordinator: Coordinator) {
        coordinator.stopFollowing()
        coordinator.walk(nil, in: container.scene)
        container.handles.show(nil, origin: nil, side: nil)
    }

    @MainActor final class Coordinator: NSObject {
        let scene = SCNScene()
        let camera = SCNNode()
        private let content = SCNNode()
        private let outline = SCNNode()
        private var outlined: Outlined?
        private struct Outlined: Equatable { let box: Region; let side: Side? }
        private var shown: Shown?
        private struct Shown: Equatable { let region: Region; let layers: ClosedRange<Int>? }
        private var walker: Walker?
        private var clock: CADisplayLink?
        private var looking: UIPanGestureRecognizer?
        private var yaw: Float = 0, pitch: Float = 0
        private weak var view: SCNView?
        var onTap: ((Vec) -> Bool)?
        private(set) var origin: Vec?
        private var task: Task<Void, Never>?
        private var followed: Region?
        private var focus = 0
        private var following: Task<Void, Never>?

        override init() {
            super.init()
            camera.camera = SCNCamera()
            camera.camera?.zFar = 4000
            camera.camera?.zNear = 0.1
            scene.rootNode.addChildNode(camera)
            scene.rootNode.addChildNode(content)
            scene.rootNode.addChildNode(outline)
        }

        func show(_ structure: Structure?, _ layers: ClosedRange<Int>?, in view: SCNView) {
            guard let structure else { return }
            let region = structure.region
            if origin == nil {
                // Places everything relative to the first region, so the view stays still while its sides move.
                origin = region.min
                let size = region.size
                let middle = SCNVector3(Float(size.x) / 2, Float(size.y) / 2, Float(size.z) / 2)
                let distance = Float(max(size.x, size.y, size.z)) * 1.5 + 4
                camera.position = SCNVector3(middle.x + distance * 0.6, middle.y + distance * 0.6, middle.z + distance)
                camera.look(at: middle)
                view.defaultCameraController.target = middle
            }
            let next = Shown(region: region, layers: layers)
            if shown != next {
                shown = next
                task?.cancel()
                let whole = structure
                task = Task {
                    var structure = whole
                    if let layers { structure = await Task.detached(priority: .userInitiated) { whole.showing(layers: layers) }.value }
                    if Task.isCancelled { return }
                    let shownPart = structure
                    // Simple shapes first, because real models can take a moment.
                    if content.childNodes.isEmpty {
                        frame(followed ?? region, in: view, isAnimated: false)
                        let mesh = await Task.detached(priority: .userInitiated) { Mesh.build(shownPart, color: BlockColors.color) }.value
                        if Task.isCancelled { return }
                        put(mesh, region, texture: nil)
                    }
                    let map = await Task.detached(priority: .userInitiated) { shownPart.variants() }.value
                    if Task.isCancelled { return }
                    guard let models = await ModelStore.shared.models(for: map.kinds) else {
                        if Task.isCancelled { return }
                        let mesh = await Task.detached(priority: .userInitiated) { Mesh.build(shownPart, color: BlockColors.color) }.value
                        if !Task.isCancelled { put(mesh, region, texture: nil) }
                        return
                    }
                    if Task.isCancelled { return }
                    let mesh = await Task.detached(priority: .userInitiated) { Mesh.build(region.size, map, models.shapes, ids: models.ids) }.value
                    if !Task.isCancelled { put(mesh, region, texture: models.texture) }
                }
            }
        }

        // ---- Keeping the box in view ----

        /// Turns around the middle of `region`, and brings it back into view once it has become small or moved off center.
        func follow(_ region: Region, _ focus: Int, in container: SceneContainer) {
            if focus != self.focus {
                self.focus = focus
                following?.cancel()
                frame(region, in: container.scene, isAnimated: true)
            }
            guard region != followed else { return }
            let isFirst = followed == nil
            followed = region
            container.scene.defaultCameraController.target = SCNVector3(middle(region))
            following?.cancel()
            if isFirst { return }
            following = Task { [weak self, weak container] in
                // Waits until the box has settled, so the view never moves under the finger.
                repeat { try? await Task.sleep(for: .milliseconds(500)) } while !Task.isCancelled && container?.handles.isTouched == true
                guard let self, let container, !Task.isCancelled, walker == nil, let camera = container.scene.pointOfView else { return }
                let now = simd_distance(camera.simdWorldPosition, middle(region))
                guard let best = distance(for: region, in: container.scene), now > best * 0.9 else { return } // zoomed in on purpose
                let view = container.scene, spot = view.projectPoint(SCNVector3(middle(region)))
                let isOff = abs(CGFloat(spot.x) / view.bounds.width - 0.5) > 0.1 || abs(CGFloat(spot.y) / view.bounds.height - 0.5) > 0.1
                if isOff || best < now * 0.75 { frame(region, in: view, isAnimated: true) }
            }
        }

        func stopFollowing() { following?.cancel() }

        private func middle(_ region: Region) -> SIMD3<Float> {
            SIMD3<Float>(offset(region.min)) + SIMD3(Float(region.size.x), Float(region.size.y), Float(region.size.z)) / 2
        }

        private func distance(for region: Region, in view: SCNView) -> Float? {
            guard let node = view.pointOfView, let camera = node.camera, view.bounds.width > 0, view.bounds.height > 0 else { return nil }
            let tall = Float(tan(camera.fieldOfView * .pi / 360)), wide = tall * Float(view.bounds.width / view.bounds.height)
            let size = SIMD3(Float(region.size.x), Float(region.size.y), Float(region.size.z))
            // Leaves some room around the box for its handles.
            return viewingDistance(size: size, right: node.simdWorldRight, up: node.simdWorldUp, front: node.simdWorldFront, tangents: [wide * 0.85, tall * 0.85]) + 1
        }

        /// Moves the camera so all of `region` fits, looking in the same direction as before.
        private func frame(_ region: Region, in view: SCNView, isAnimated: Bool) {
            guard let camera = view.pointOfView, let distance = distance(for: region, in: view) else { return }
            view.defaultCameraController.stopInertia()
            SCNTransaction.begin()
            SCNTransaction.animationDuration = isAnimated ? 0.4 : 0
            camera.simdPosition = middle(region) - camera.simdWorldFront * distance
            SCNTransaction.commit()
            view.defaultCameraController.target = SCNVector3(middle(region))
        }

        @objc func tapped(_ tap: UITapGestureRecognizer) {
            guard let onTap, let view = tap.view as? SCNView, let camera = view.pointOfView else { return }
            let options: [SCNHitTestOption: Any] = [.rootNode: content, .searchMode: SCNHitTestSearchMode.all.rawValue, .backFaceCulling: false]
            let eye = content.simdConvertPosition(camera.presentation.simdWorldPosition, from: nil)
            for hit in view.hitTest(tap.location(in: view), options: options) {
                let point = SIMD3<Float>(hit.simdLocalCoordinates)
                let inside = point + simd_normalize(point - eye) * 0.02
                if onTap(Vec(Int(inside.x.rounded(.down)), Int(inside.y.rounded(.down)), Int(inside.z.rounded(.down)))) { return }
                if hit.node.name == "solid" { return } // see through glass and water, but not walls
            }
        }

        // ---- Walking ----

        func walk(_ walker: Walker?, in view: SCNView) {
            guard walker !== self.walker else { return }
            self.walker = walker
            self.view = view
            clock?.invalidate()
            clock = nil
            if let looking { view.removeGestureRecognizer(looking) }
            looking = nil
            view.allowsCameraControl = walker == nil
            guard walker != nil, let camera = view.pointOfView else { return }
            // Keeps the current view, but level.
            let front = camera.simdWorldFront
            yaw = atan2(-front.x, -front.z)
            pitch = asin(max(-1, min(1, front.y)))
            aim(camera)
            let pan = UIPanGestureRecognizer(target: self, action: #selector(look))
            view.addGestureRecognizer(pan)
            looking = pan
            let clock = CADisplayLink(target: self, selector: #selector(step))
            clock.add(to: .main, forMode: .common)
            self.clock = clock
        }

        private func aim(_ camera: SCNNode) {
            camera.simdOrientation = simd_quatf(angle: yaw, axis: [0, 1, 0]) * simd_quatf(angle: pitch, axis: [1, 0, 0])
        }

        @objc private func look(_ pan: UIPanGestureRecognizer) {
            guard let view, let camera = view.pointOfView else { return }
            let move = pan.translation(in: view)
            pan.setTranslation(.zero, in: view)
            // Like Minecraft's touch controls: dragging right looks right.
            yaw -= Float(move.x) * 0.005
            pitch = max(-1.5, min(1.5, pitch - Float(move.y) * 0.005))
            aim(camera)
        }

        @objc private func step(_ clock: CADisplayLink) {
            guard let walker, let camera = view?.pointOfView, walker.move != .zero || walker.turn != .zero else { return }
            let time = Float(min(clock.targetTimestamp - clock.timestamp, 0.05))
            // Blocks a second. Faster far away, and walking speed up close and inside.
            var speed: Float = 9
            if let region = followed {
                let half = SIMD3(Float(region.size.x), Float(region.size.y), Float(region.size.z)) / 2
                speed = max(speed, simd_length(simd_max(abs(camera.simdPosition - middle(region)) - half, .zero)) * 1.2)
            }
            if walker.turn.width != 0 {
                yaw -= Float(walker.turn.width) * 2 * time
                aim(camera)
            }
            // Forward is where you look, so a build below can be reached with one stick.
            let forward = camera.simdWorldFront, right = SIMD3(cos(yaw), 0, -sin(yaw))
            camera.simdPosition += (forward * Float(-walker.move.height) + right * Float(walker.move.width) + [0, Float(-walker.turn.height), 0]) * speed * time
        }

        private func put(_ mesh: (solid: WorldKit.Mesh, clear: WorldKit.Mesh), _ region: Region, texture: UIImage?) {
            content.childNodes.forEach { $0.removeFromParentNode() }
            content.position = offset(region.min)
            for (part, isClear) in [(mesh.solid, false), (mesh.clear, true)] where !part.indices.isEmpty {
                let node = SCNNode(geometry: geometry(part, isClear: isClear, texture: texture))
                node.name = isClear ? "clear" : "solid"
                // Always after solid blocks. Otherwise the order depends on the camera, and walls can be drawn over glass.
                node.renderingOrder = isClear ? 1 : 0
                content.addChildNode(node)
            }
        }

        private func offset(_ v: Vec) -> SCNVector3 {
            let o = origin ?? v
            return SCNVector3(Float(v.x - o.x), Float(v.y - o.y), Float(v.z - o.z))
        }

        /// Draws the edges of the box, which show through blocks, and colors the chosen side.
        func updateBox(_ box: Region?, _ side: Side?) {
            let next = box.map { Outlined(box: $0, side: side) }
            guard next != outlined else { return }
            outlined = next
            outline.childNodes.forEach { $0.removeFromParentNode() }
            guard let box else { return }
            outline.position = offset(box.min)
            let size = SIMD3(Float(box.size.x), Float(box.size.y), Float(box.size.z))
            let thick = 0.04 + size.max() * 0.003
            for axis in 0..<3 {
                for corner in 0..<4 {
                    var middle = SIMD3<Float>.zero, length = SIMD3<Float>(repeating: thick)
                    middle[axis] = size[axis] / 2
                    length[axis] = size[axis] + thick
                    let (a, b) = ((axis + 1) % 3, (axis + 2) % 3)
                    middle[a] = corner & 1 == 0 ? 0 : size[a]
                    middle[b] = corner & 2 == 0 ? 0 : size[b]
                    addBar(at: middle, size: length, .cyan, showsThrough: true)
                }
            }
            if let side {
                var middle = size / 2, length = size
                middle[side.axis] = side.isMax ? size[side.axis] + 0.05 : -0.05
                length[side.axis] = 0.06
                addBar(at: middle, size: length, .cyan.withAlphaComponent(0.35), showsThrough: false)
            }
        }

        private func addBar(at middle: SIMD3<Float>, size: SIMD3<Float>, _ color: UIColor, showsThrough: Bool) {
            let bar = SCNBox(width: CGFloat(size.x), height: CGFloat(size.y), length: CGFloat(size.z), chamferRadius: 0)
            let material = SCNMaterial()
            material.lightingModel = .constant
            material.diffuse.contents = color
            material.writesToDepthBuffer = false
            material.readsFromDepthBuffer = !showsThrough
            bar.materials = [material]
            let node = SCNNode(geometry: bar)
            node.simdPosition = middle
            node.renderingOrder = showsThrough ? 11 : 10
            outline.addChildNode(node)
        }

        private func geometry(_ mesh: WorldKit.Mesh, isClear: Bool, texture: UIImage?) -> SCNGeometry {
            // SceneKit expects vertex colors in linear light.
            let colors = mesh.colors.map { c in SIMD4(pow(c.x, 2.2), pow(c.y, 2.2), pow(c.z, 2.2), c.w) }
            let colorSource = SCNGeometrySource(data: colors.withUnsafeBytes { Data($0) }, semantic: .color, vectorCount: colors.count,
                                                usesFloatComponents: true, componentsPerVector: 4, bytesPerComponent: 4, dataOffset: 0, dataStride: 16)
            let positions = SCNGeometrySource(data: mesh.positions.withUnsafeBytes { Data($0) }, semantic: .vertex, vectorCount: mesh.positions.count,
                                              usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: 16)
            var sources = [positions, colorSource]
            if texture != nil {
                sources.append(SCNGeometrySource(data: mesh.uvs.withUnsafeBytes { Data($0) }, semantic: .texcoord, vectorCount: mesh.uvs.count,
                                                 usesFloatComponents: true, componentsPerVector: 2, bytesPerComponent: 4, dataOffset: 0, dataStride: 8))
            }
            let geometry = SCNGeometry(sources: sources, elements: [SCNGeometryElement(indices: mesh.indices, primitiveType: .triangles)])
            let material = SCNMaterial()
            material.lightingModel = .constant
            if let texture {
                material.diffuse.contents = texture
                material.diffuse.magnificationFilter = .nearest
                material.diffuse.minificationFilter = .nearest
                material.diffuse.mipFilter = .none
                material.isDoubleSided = true // plants are flat
                if !isClear { material.shaderModifiers = [.fragment: "if (_output.color.a < 0.5) { discard_fragment(); }"] }
            }
            material.blendMode = .replace
            if isClear {
                material.blendMode = .alpha
                material.writesToDepthBuffer = false
            }
            geometry.materials = [material]
            return geometry
        }
    }
}

/// What the joysticks are asking for while walking, from -1 to 1. Up is negative.
@MainActor
final class Walker {
    /// Left stick: sideways, and forward or back.
    var move = CGSize.zero
    /// Right stick: turning, and up or down.
    var turn = CGSize.zero
}

struct WalkControls: View {
    let walker: Walker

    var body: some View {
        HStack {
            Joystick(label: "Move", icons: ["chevron.up", "chevron.right", "chevron.down", "chevron.left"]) { walker.move = $0 }
            Spacer()
            Joystick(label: "Turn and fly", icons: ["arrow.up.to.line", "arrow.turn.up.right", "arrow.down.to.line", "arrow.turn.up.left"]) { walker.turn = $0 }
        }
        .padding(20)
    }
}

private struct Joystick: View {
    let label: String
    /// Top, right, bottom, left.
    let icons: [String]
    let onChange: (CGSize) -> Void
    @State private var stick = CGSize.zero
    private let radius = 56.0

    var body: some View {
        Circle()
            .fill(.regularMaterial)
            .frame(width: radius * 2, height: radius * 2)
            .overlay {
                ForEach(icons.indices, id: \.self) { i in
                    let angle = Double(i) * .pi / 2
                    Image(systemName: icons[i]).font(.caption.bold()).foregroundStyle(.secondary)
                        .offset(x: sin(angle) * (radius - 13), y: -cos(angle) * (radius - 13))
                }
            }
            .overlay { Circle().fill(.white).shadow(radius: 2).frame(width: 44, height: 44).offset(stick) }
            .contentShape(.circle)
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { value in
                    var x = value.location.x - radius, y = value.location.y - radius
                    let length = hypot(x, y)
                    if length > radius { x *= radius / length; y *= radius / length }
                    stick = CGSize(width: x, height: y)
                    // Ignores a slight slant, so flying straight up doesn't also turn.
                    func part(_ v: Double) -> Double { abs(v) < radius * 0.2 ? 0 : v / radius }
                    onChange(CGSize(width: part(x), height: part(y)))
                }
                .onEnded { _ in stick = .zero; onChange(.zero) })
            .onDisappear { onChange(.zero) }
            .accessibilityElement()
            .accessibilityLabel(label)
    }
}
