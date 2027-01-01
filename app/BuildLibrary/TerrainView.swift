import SceneKit
import SwiftUI
import WorldKit

/// How far the 3D view loads around the middle of the screen, in blocks.
enum ViewDistance: Int, CaseIterable {
    case near = 128, medium = 256, far = 512
    var title: String {
        switch self {
        case .near: "Near"
        case .medium: "Medium"
        case .far: "Far"
        }
    }
}

/// From where the 3D view looks at the world.
@MainActor @Observable
final class TerrainCamera {
    /// Turned to the right from north, and down from level, in radians.
    var yaw: Float = -.pi / 6
    var pitch: Float = .pi / 4
}

/// The world in 3D without perspective, like a city-building game. It looks at the same place as the 2D map.
/// Drag to move, pinch to zoom, twist to turn, and drag up or down with two fingers to tilt.
struct TerrainView: UIViewRepresentable {
    let model: MapModel
    let camera: TerrainCamera
    let distance: ViewDistance
    // Read here, so the view is updated when the map changes them.
    let center: CGPoint, scale: Double, dimension: WorldDimension
    let yaw: Float, pitch: Float

    init(model: MapModel, camera: TerrainCamera, distance: ViewDistance) {
        self.model = model
        self.camera = camera
        self.distance = distance
        center = model.center
        scale = model.scale
        dimension = model.dimension
        yaw = camera.yaw
        pitch = camera.pitch
    }

    func makeCoordinator() -> Coordinator { Coordinator(model: model, camera: camera) }

    func makeUIView(context: Context) -> SCNView {
        let view = TerrainSceneView()
        view.scene = context.coordinator.scene
        view.pointOfView = context.coordinator.eye
        view.backgroundColor = UIColor(white: 0.1, alpha: 1)
        view.antialiasingMode = .multisampling2X
        view.isAccessibilityElement = true
        view.accessibilityLabel = "3D map"
        context.coordinator.attach(to: view)
        return view
    }

    func updateUIView(_ view: SCNView, context: Context) { context.coordinator.update(distance) }

    static func dismantleUIView(_ view: SCNView, coordinator: Coordinator) { coordinator.stop() }

    /// Tells when its size changes, because the zoom is in points for each block.
    final class TerrainSceneView: SCNView {
        var onResize: (() -> Void)?
        private var last = CGSize.zero
        override func layoutSubviews() {
            super.layoutSubviews()
            if bounds.size != last { last = bounds.size; onResize?() }
        }
    }

    @MainActor final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        let scene = SCNScene()
        let eye = SCNNode()
        private let model: MapModel
        private let camera: TerrainCamera
        private weak var view: TerrainSceneView?
        private var distance = ViewDistance.medium
        private var terrain: Terrain
        private var dimension: WorldDimension
        private var tiles: [TerrainKey: Tile] = [:]
        private struct Tile {
            let node: SCNNode?
            let heights: [Int16]
            /// The heights that have blocks. Without a node, those were too far off the screen to keep.
            let range: ClosedRange<Int>?
            /// With real models and textures, shown in place of `node`.
            var detail: SCNNode?
        }
        private var refining: Task<Void, Never>?
        private var isClose = false
        /// Textures can't be had without internet the first time, so wait before asking again.
        private var retryAt = Date.distantPast
        private var paints: (texture: UIImage, solid: SCNMaterial, clear: SCNMaterial)?
        private let solid = Coordinator.material(isClear: false)
        private let clear = Coordinator.material(isClear: true)
        /// Every material in use. Tiles keep the texture they were made with, so there can be several, which all need to know where the middle is.
        private let materials = NSHashTable<SCNMaterial>.weakObjects()
        /// From where to where the ground fades out, counted from the middle.
        private var fade = SIMD2<Float>(1000, 1001)
        private var wanted: [TerrainKey] = []
        private var loading: Set<TerrainKey> = []
        private var generation = 0
        private var lastLoad: Loaded?
        private struct Loaded: Equatable { let key: TerrainKey, radius: Double, yaw: Float, pitch: Float }
        /// Positions are kept small, because numbers far from 0 are less exact.
        private var origin: TerrainKey
        /// The height the middle of the screen is at.
        private var focus: Float = 64
        /// The place last set here. A different one comes from a menu, such as Go to Player.
        private var place: CGPoint
        private var clock: CADisplayLink?
        private var speed = CGPoint.zero
        private var isTilting = false
        private var isTurning = false

        init(model: MapModel, camera: TerrainCamera) {
            self.model = model
            self.camera = camera
            dimension = model.dimension
            place = model.center
            origin = Self.key(model.center)
            terrain = Self.terrain(model)
            super.init()
            materials.add(solid)
            materials.add(clear)
            let lens = SCNCamera()
            lens.usesOrthographicProjection = true
            lens.zNear = 1
            lens.zFar = 4000
            eye.camera = lens
            scene.rootNode.addChildNode(eye)
            findGround()
        }

        private func findGround() {
            focus = Float((terrain.ground(x: Int(place.x.rounded(.down)), z: Int(place.y.rounded(.down))) ?? 63) + 1)
        }

        private static func terrain(_ model: MapModel) -> Terrain {
            Terrain(world: model.world, dimension: model.dimension) { BlockColors.color($0) }
        }

        private static func key(_ p: CGPoint) -> TerrainKey {
            TerrainKey(x: Int((p.x / Double(TerrainTile.size)).rounded(.down)), z: Int((p.y / Double(TerrainTile.size)).rounded(.down)))
        }

        func attach(to view: TerrainSceneView) {
            self.view = view
            view.onResize = { [weak self] in self?.look() }
            let pan = UIPanGestureRecognizer(target: self, action: #selector(move))
            pan.maximumNumberOfTouches = 1
            let tilt = UIPanGestureRecognizer(target: self, action: #selector(tilt))
            tilt.minimumNumberOfTouches = 2
            tilt.maximumNumberOfTouches = 2
            tilt.name = "tilt"
            let gestures = [pan, tilt, UIPinchGestureRecognizer(target: self, action: #selector(zoom)), UIRotationGestureRecognizer(target: self, action: #selector(turn))]
            for gesture in gestures {
                gesture.delegate = self
                view.addGestureRecognizer(gesture)
            }
        }

        func stop() {
            clock?.invalidate()
            clock = nil
            generation += 1
            wanted = []
            refining?.cancel()
        }

        // ---- Looking ----

        func update(_ distance: ViewDistance) {
            self.distance = distance
            if model.dimension != dimension {
                dimension = model.dimension
                terrain = Self.terrain(model)
                forget()
                place = model.center
                findGround()
            }
            if model.center != place {
                place = model.center
                stopSliding()
                findGround()
            }
            let here = Self.key(place)
            if abs(here.x - origin.x) > 256 || abs(here.z - origin.z) > 256 {
                origin = here
                for (key, tile) in tiles { tile.node?.simdPosition = position(key); tile.detail?.simdPosition = position(key) }
            }
            look()
        }

        private func forget() {
            generation += 1
            tiles.values.forEach { $0.node?.removeFromParentNode(); $0.detail?.removeFromParentNode() }
            refining?.cancel()
            refining = nil
            tiles = [:]
            loading = []
            lastLoad = nil
        }

        private func position(_ key: TerrainKey) -> SIMD3<Float> {
            SIMD3(Float((key.x - origin.x) * TerrainTile.size), 0, Float((key.z - origin.z) * TerrainTile.size))
        }

        private var front: SIMD3<Float> {
            [sin(camera.yaw) * cos(camera.pitch), -sin(camera.pitch), -cos(camera.yaw) * cos(camera.pitch)]
        }

        /// Where the middle of the screen is.
        private var target: SIMD3<Float> {
            let size = Double(TerrainTile.size)
            return [Float(place.x - Double(origin.x) * size), focus, Float(place.y - Double(origin.z) * size)]
        }

        /// Keeps the zoom where the loaded part fills a good part of the screen.
        private func allowed(_ scale: Double) -> Double {
            let wide = view.map { max($0.bounds.width, $0.bounds.height) } ?? 800
            return min(max(scale, wide / Double(distance.rawValue) / 2.2), 24)
        }

        private func look() {
            guard let view, view.bounds.height > 0 else { return }
            let scale = allowed(model.scale)
            if scale != model.scale {
                // Not now, because SwiftUI may be drawing.
                Task { if model.scale < scale { model.scale = scale } }
            }
            SCNTransaction.begin()
            SCNTransaction.animationDuration = 0
            eye.camera?.orthographicScale = view.bounds.height / 2 / scale
            eye.simdOrientation = simd_quatf(angle: -camera.yaw, axis: [0, 1, 0]) * simd_quatf(angle: -camera.pitch, axis: [1, 0, 0])
            eye.simdPosition = target - front * 2000
            load(scale, view.bounds.size)
            materials.allObjects.forEach(light)
            SCNTransaction.commit()
            // Small blocks don't need textures. The gap between the two keeps it from switching back and forth.
            isClose = scale > (isClose ? 3.5 : 4.5)
            refine()
        }

        // ---- Loading ----

        // Without perspective, all blocks on one line away from the eye are at the same place on the screen. So distances are measured
        // where those lines reach one fixed height. That way nothing changes when the middle of the screen turns out to be higher or lower.

        /// How far a line of sight moves sideways for each block it goes down.
        private var slope: SIMD2<Double> { SIMD2(Double(front.x), Double(front.z)) / Double(sin(camera.pitch)) }
        private var middle: SIMD2<Double> { SIMD2(place.x, place.y) + slope * Double(focus - 64) }

        /// How far the closest part of a tile is from the middle of the screen. Without `range`, its blocks could be at any height.
        private func away(_ key: TerrainKey, _ range: ClosedRange<Int>?) -> Double {
            let range = range ?? (dimension == .overworld ? -64...319 : dimension == .nether ? 0...100 : 0...255)
            let center = SIMD2(Double(key.x) + 0.5, Double(key.z) + 0.5) * Double(TerrainTile.size) - middle
            let low = center + slope * Double(range.lowerBound - 64), along = slope * Double(range.count)
            let length = (along * along).sum(), t = length > 0 ? min(max(-(low * along).sum() / length, 0), 1) : 0
            let closest = low + along * t
            return max(0, hypot(closest.x, closest.y) - Double(TerrainTile.size) * 0.71)
        }

        /// Loads what the screen can show, closest to the middle first, and lets go of what is far away.
        private func load(_ scale: Double, _ size: CGSize) {
            let corner = hypot(size.width / 2, size.height / 2 / Double(sin(camera.pitch))) / scale
            // Zoomed in, the fading starts just off the screen. It follows the zoom smoothly, and what is loaded goes a bit further.
            let end = min(corner / 0.8, Double(distance.rawValue) - 20)
            fade = [Float(end * 0.8), Float(end)]
            let radius = (min(end * 1.25, Double(distance.rawValue)) / 32).rounded(.up) * 32, middle = middle
            let now = Loaded(key: Self.key(CGPoint(x: middle.x, y: middle.y)), radius: radius, yaw: (camera.yaw * 10).rounded(), pitch: (camera.pitch * 20).rounded())
            if now == lastLoad { return }
            lastLoad = now
            // Keeps some extra, so small moves back and forth cost nothing.
            for (key, tile) in tiles where away(key, tile.range) > Double(distance.rawValue) + 128 {
                tile.node?.removeFromParentNode()
                tile.detail?.removeFromParentNode()
                tiles[key] = nil
            }
            // Every tile with a block that could be in the circle, however high or low.
            let ends = [-64.0, 320].map { middle - slope * ($0 - 64) }, tile = Double(TerrainTile.size)
            func span(_ i: Int) -> ClosedRange<Int> {
                Int(((min(ends[0][i], ends[1][i]) - radius) / tile).rounded(.down))...Int(((max(ends[0][i], ends[1][i]) + radius) / tile).rounded(.down))
            }
            func order(_ key: TerrainKey) -> Double { hypot((Double(key.x) + 0.5) * tile - place.x, (Double(key.z) + 0.5) * tile - place.y) }
            wanted = span(1).flatMap { z in span(0).map { TerrainKey(x: $0, z: z) } }
                .filter { key in
                    if loading.contains(key) { return false }
                    guard let known = tiles[key] else { return away(key, nil) <= radius }
                    return known.node == nil && known.range.map { away(key, $0) <= radius } == true
                }
                .sorted { order($0) > order($1) }
            while loading.count < 4, startNext() {}
        }

        /// Made away from the main thread, and then only used on it.
        private struct Made: @unchecked Sendable { let node: SCNNode?; var heights: [Int16] = []; var range: ClosedRange<Int>? }

        private func startNext() -> Bool {
            guard let key = wanted.popLast() else { return false }
            loading.insert(key)
            let (terrain, generation, paints) = (terrain, generation, Paints(solid: solid, clear: clear))
            Task { [weak self] in
                let made = await Task.detached(priority: .userInitiated) { () -> Made in
                    guard let tile = terrain.tile(key) else { return Made(node: nil) }
                    return Made(node: Self.node(tile.solid, tile.clear, paints), heights: tile.heights, range: tile.range)
                }.value
                guard let self, generation == self.generation else { return }
                loading.remove(key)
                // A build high up or deep down can be far off the screen, even if it is close by.
                let isNear = made.range.map { self.away(key, $0) <= Double(self.distance.rawValue) + 96 } ?? false
                tiles[key] = Tile(node: isNear ? made.node : nil, heights: made.heights, range: made.range)
                if isNear, let node = made.node {
                    node.simdPosition = position(key)
                    scene.rootNode.addChildNode(node)
                }
                _ = startNext()
                refine()
            }
            return true
        }

        // ---- Textures ----

        /// Shared by many tiles. Only changed on the main thread.
        private struct Paints: @unchecked Sendable { let solid: SCNMaterial, clear: SCNMaterial }
        private static let detailReach = 208.0

        /// Draws the closest tiles with real models, a few at a time, and takes those away again that aren't needed.
        private func refine() {
            for (key, tile) in tiles {
                guard let detail = tile.detail else { continue }
                if away(key, tile.range) > Self.detailReach + 64 {
                    detail.removeFromParentNode()
                    tile.node?.isHidden = false
                    tiles[key]?.detail = nil
                } else if detail.isHidden == isClose { // kept while zoomed out, to have it back at once
                    detail.isHidden = !isClose
                    tile.node?.isHidden = isClose
                }
            }
            guard isClose, refining == nil, Date.now > retryAt else { return }
            let reach = min(Self.detailReach, Double(fade.y))
            let next = tiles.filter { $1.node != nil && $1.detail == nil && away($0, $1.range) < reach }.sorted { away($0.key, $0.value.range) < away($1.key, $1.value.range) }.prefix(10).map(\.key)
            if next.isEmpty { return }
            let (terrain, generation) = (terrain, generation)
            refining = Task { [weak self] in
                let found = await Task.detached(priority: .userInitiated) { next.map { ($0, terrain.blocks($0)) } }.value
                var kinds: [BlockVariant] = [], places: [BlockVariant: Int] = [:]
                for kind in found.flatMap({ $0.1?.kinds ?? [] }) where places[kind] == nil { places[kind] = kinds.count; kinds.append(kind) }
                let models = Task.isCancelled ? nil : await ModelStore.shared.models(for: kinds)
                guard let self, generation == self.generation, !Task.isCancelled else { return }
                guard let models else {
                    retryAt = .now + 20
                    refining = nil
                    return
                }
                if ModelStore.shared.status == .plain { retryAt = .now + 20 }
                if paints?.texture !== models.texture {
                    let new = (models.texture, Self.material(isClear: false, texture: models.texture), Self.material(isClear: true, texture: models.texture))
                    for material in [new.1, new.2] { materials.add(material); light(material) }
                    paints = new
                }
                let paint = Paints(solid: paints!.solid, clear: paints!.clear), places_ = places
                for (key, blocks) in found {
                    let made = await Task.detached(priority: .userInitiated) { () -> Made in
                        guard let blocks else { return Made(node: SCNNode()) }
                        let parts = blocks.drawn(models.shapes, ids: blocks.kinds.map { models.ids[places_[$0]!] })
                        return Made(node: Self.node(parts.solid, parts.clear, paint))
                    }.value
                    guard generation == self.generation, !Task.isCancelled else { return }
                    // It may have been let go in the meantime.
                    guard let node = made.node, tiles[key]?.node != nil else { continue }
                    node.simdPosition = position(key)
                    scene.rootNode.addChildNode(node)
                    node.isHidden = !isClose
                    tiles[key]?.node?.isHidden = isClose
                    tiles[key]?.detail = node
                }
                refining = nil
                refine()
            }
        }

        private nonisolated static func node(_ solid: TerrainTile.Part, _ clear: TerrainTile.Part, _ paints: Paints) -> SCNNode {
            let node = SCNNode()
            for (part, isClear) in [(solid, false), (clear, true)] where !part.indices.isEmpty {
                let data = part.vertices.withUnsafeBytes { Data($0) }, stride = MemoryLayout<TerrainTile.Vertex>.stride
                var sources = [
                    SCNGeometrySource(data: data, semantic: .vertex, vectorCount: part.vertices.count, usesFloatComponents: true,
                                      componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: stride),
                    SCNGeometrySource(data: data, semantic: .color, vectorCount: part.vertices.count, usesFloatComponents: true,
                                      componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 12, dataStride: stride),
                ]
                if !part.uvs.isEmpty {
                    sources.append(SCNGeometrySource(data: part.uvs.withUnsafeBytes { Data($0) }, semantic: .texcoord, vectorCount: part.uvs.count, usesFloatComponents: true,
                                                     componentsPerVector: 2, bytesPerComponent: 4, dataOffset: 0, dataStride: 8))
                }
                let geometry = SCNGeometry(sources: sources, elements: [SCNGeometryElement(indices: part.indices, primitiveType: .triangles)])
                geometry.materials = [isClear ? paints.clear : paints.solid]
                let child = SCNNode(geometry: geometry)
                child.renderingOrder = isClear ? 1 : 0
                node.addChildNode(child)
            }
            return node
        }

        /// One of each is used for all tiles, or for all that share a texture.
        private static func material(isClear: Bool, texture: UIImage? = nil) -> SCNMaterial {
            let material = SCNMaterial()
            material.lightingModel = .constant
            if let texture {
                material.diffuse.contents = texture
                material.diffuse.magnificationFilter = .nearest
                material.diffuse.minificationFilter = .nearest
                material.diffuse.mipFilter = .none
                material.isDoubleSided = true // plants are flat
            } else if isClear { material.transparency = 0.55 }
            // SceneKit works in linear light. The ground fades into the background far from the middle.
            material.shaderModifiers = [.geometry: """
                #pragma arguments
                float3 middle;
                float2 fade;
                float2 slope;
                #pragma varyings
                float gone;
                #pragma body
                _geometry.color.rgb = pow(_geometry.color.rgb, float3(2.2));
                float3 spot = (scn_node.modelTransform * _geometry.position).xyz;
                out.gone = smoothstep(fade.x, fade.y, distance(spot.xz + slope * (spot.y - 64.0), middle.xz));
                """, .fragment: """
                #pragma varyings
                float gone;
                #pragma body
                \(texture != nil && !isClear ? "if (_output.color.a < 0.5) { discard_fragment(); }" : "")
                \(isClear ? "_output.color *= 1.0 - in.gone;" : "_output.color.rgb = mix(_output.color.rgb, float3(0.01), in.gone);")
                """]
            material.blendMode = isClear ? .alpha : .replace
            material.writesToDepthBuffer = !isClear
            return material
        }

        /// Tells a material where the middle of the screen is, for the fading.
        private func light(_ material: SCNMaterial) {
            let middle = middle, size = Double(TerrainTile.size)
            material.setValue(SCNVector3(middle.x - Double(origin.x) * size, 0, middle.y - Double(origin.z) * size), forKey: "middle")
            material.setValue(CGPoint(x: slope.x, y: slope.y), forKey: "slope")
            material.setValue(CGPoint(x: CGFloat(fade.x), y: CGFloat(fade.y)), forKey: "fade")
        }

        // ---- The ground ----

        /// The top of the ground in world coordinates, or nil where nothing is loaded.
        private func height(atX x: Double, z: Double) -> Float? {
            let key = Self.key(CGPoint(x: x, y: z)), size = TerrainTile.size
            guard let heights = tiles[key]?.heights, !heights.isEmpty else { return nil }
            let h = heights[(Int(z.rounded(.down)) - key.z * size) * size + Int(x.rounded(.down)) - key.x * size]
            return h == .min ? nil : Float(h) + 1
        }

        /// Takes the block that is really in the middle of the screen as the new place. Nothing moves on the screen,
        /// but turning goes around that block, and the 2D map opens exactly there.
        private func settle() {
            let front = front
            var t = (focus - 330) / sin(camera.pitch) // where the line is at the top of the world
            let end = (focus + 70) / sin(camera.pitch)
            while t < end {
                let x = place.x + Double(front.x * t), z = place.y + Double(front.z * t), y = focus + front.y * t
                if let ground = height(atX: x, z: z), y <= ground {
                    focus = y
                    go(to: CGPoint(x: x, y: z))
                    return
                }
                t += 0.5
            }
        }

        private func go(to point: CGPoint) {
            place = point
            model.center = point
            look()
        }

        // ---- Fingers ----

        /// Moves the ground by this many points on the screen.
        private func slide(_ dx: Double, _ dy: Double) {
            let scale = allowed(model.scale), (s, c) = (Double(sin(camera.yaw)), Double(cos(camera.yaw)))
            let right = -dx / scale, ahead = dy / scale / Double(sin(camera.pitch))
            go(to: CGPoint(x: place.x + c * right + s * ahead, y: place.y + s * right - c * ahead))
        }

        @objc private func move(_ pan: UIPanGestureRecognizer) {
            switch pan.state {
            case .began: stopSliding()
            case .changed:
                let by = pan.translation(in: view)
                pan.setTranslation(.zero, in: view)
                slide(by.x, by.y)
            case .ended:
                speed = pan.velocity(in: view)
                guard hypot(speed.x, speed.y) > 80 else { settle(); return }
                let clock = CADisplayLink(target: self, selector: #selector(glide))
                clock.add(to: .main, forMode: .common)
                self.clock = clock
            case .cancelled, .failed: settle()
            default: break
            }
        }

        private func stopSliding() {
            clock?.invalidate()
            clock = nil
            speed = .zero
        }

        /// Slows down after the finger lets go.
        @objc private func glide(_ clock: CADisplayLink) {
            let time = min(clock.targetTimestamp - clock.timestamp, 0.05)
            guard hypot(speed.x, speed.y) > 20 else { stopSliding(); settle(); return }
            slide(speed.x * time, speed.y * time)
            let left = pow(0.02, time)
            speed = CGPoint(x: speed.x * left, y: speed.y * left)
        }

        @objc private func zoom(_ pinch: UIPinchGestureRecognizer) {
            if pinch.state == .began { stopSliding(); settle() }
            guard pinch.state == .changed, let view, !isTilting else { pinch.scale = 1; return }
            let old = allowed(model.scale), new = allowed(old * pinch.scale)
            pinch.scale = 1
            // Keeps the block between the fingers where it is.
            let spot = pinch.location(in: view), dx = spot.x - view.bounds.midX, dy = spot.y - view.bounds.midY
            model.scale = new
            slide(dx - dx * new / old, dy - dy * new / old)
        }

        @objc private func turn(_ rotation: UIRotationGestureRecognizer) {
            if rotation.state == .began { stopSliding(); settle(); isTurning = false }
            guard rotation.state == .changed, !isTilting else { rotation.rotation = 0; return }
            // Fingers always twist a little while zooming.
            if !isTurning {
                guard abs(rotation.rotation) > 0.2 else { return }
                isTurning = true
                rotation.rotation = 0
            }
            camera.yaw = remainder(camera.yaw - Float(rotation.rotation), 2 * .pi)
            rotation.rotation = 0
            look()
        }

        @objc private func tilt(_ pan: UIPanGestureRecognizer) {
            switch pan.state {
            case .began: isTilting = true; stopSliding(); settle()
            case .changed:
                camera.pitch = min(max(camera.pitch + Float(pan.translation(in: view).y) * 0.005, 0.5), .pi / 2)
                pan.setTranslation(.zero, in: view)
                look()
            default: isTilting = false
            }
        }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { other.view === gesture.view }

        /// Moving the map to the right must not also go back to the page before.
        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { other.view !== gesture.view }

        /// Two fingers tilt only if they start straight up or down. Otherwise they zoom or turn.
        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard gesture.name == "tilt", let pan = gesture as? UIPanGestureRecognizer else { return true }
            let speed = pan.velocity(in: view)
            return abs(speed.y) > abs(speed.x) * 2
        }
    }
}
