import SceneKit
import SwiftUI
import WorldKit

struct BoxDrag {
    /// The box when the drag began.
    let start: Region
    let side: Side
    /// How far out the side has been dragged. Negative is inward.
    let blocks: Int
}

/// The 3D view with the box's handles on top. They are siblings, so dragging a handle never turns the camera.
final class SceneContainer: UIView {
    let scene = SCNView()
    let handles: BoxHandles

    init() {
        handles = BoxHandles(scene: scene)
        super.init(frame: .zero)
        clipsToBounds = true
        for view in [scene, handles] {
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(view)
        }
    }

    required init?(coder: NSCoder) { fatalError("Not used") }
}

/// Squares on the corners and dots on the sides of a box. A dot moves its side. A square moves whichever of its three sides you drag toward.
final class BoxHandles: UIView {
    var onDrag: ((BoxDrag?) -> Void)?

    private struct Handle {
        let sides: [Side]
        let view: UIView
        var center = CGPoint.zero
        var isVisible = false
        var depth: Float = 0
    }

    private let scene: SCNView
    private var handles: [Handle] = []
    private var box: Region?
    private var origin = Vec(0, 0, 0)
    private var clock: CADisplayLink?
    var isTouched: Bool { touched != nil }
    private var touched: (handle: Int, at: CGPoint)?
    private var drag: (start: Region, side: Side, point: SIMD3<Float>, from: Float)?
    /// Fingers are wide, so handles react to touches this far from their middle.
    private let reach = 26.0

    init(scene: SCNView) {
        self.scene = scene
        super.init(frame: .zero)
        isHidden = true
        for x in [Side.west, .east] { for y in [Side.bottom, .top] { for z in [Side.north, .south] { add([x, y, z]) } } }
        for side in Side.allCases { add([side]) }
        let pan = UILongPressGestureRecognizer(target: self, action: #selector(dragged))
        pan.minimumPressDuration = 0 // starts at once, so the exact starting point is known
        addGestureRecognizer(pan)
    }

    required init?(coder: NSCoder) { fatalError("Not used") }

    private func add(_ sides: [Side]) {
        let isCorner = sides.count > 1, size = isCorner ? 20.0 : 24.0
        let view = UIView(frame: CGRect(x: 0, y: 0, width: size, height: size))
        view.isUserInteractionEnabled = false
        view.backgroundColor = .white
        view.layer.cornerRadius = isCorner ? 5 : size / 2
        view.layer.borderWidth = 3
        view.layer.shadowOpacity = 0.4
        view.layer.shadowRadius = 2
        view.layer.shadowOffset = .zero
        view.isAccessibilityElement = true
        view.accessibilityLabel = isCorner ? "\(sides[1].rawValue) \(sides[2].rawValue.lowercased())\(sides[0].rawValue.lowercased()) corner" : "\(sides[0].rawValue) handle"
        addSubview(view)
        handles.append(Handle(sides: sides, view: view))
    }

    func show(_ box: Region?, origin: Vec?, side: Side?) {
        self.box = box
        self.origin = origin ?? Vec(0, 0, 0)
        isHidden = box == nil
        if box == nil {
            clock?.invalidate()
            clock = nil
            if drag != nil || touched != nil { finish() }
            return
        }
        for handle in handles {
            handle.view.layer.borderColor = (handle.sides == [side].compactMap { $0 } ? UIColor.systemOrange : .systemCyan).cgColor
        }
        if clock == nil {
            // The camera can move at any time, so the handles follow it every frame.
            clock = CADisplayLink(target: self, selector: #selector(place))
            clock?.add(to: .main, forMode: .common)
        }
        place()
    }

    private func point(_ sides: [Side]) -> SIMD3<Float> {
        guard let box else { return .zero }
        let low = SIMD3(Float(box.min.x - origin.x), Float(box.min.y - origin.y), Float(box.min.z - origin.z))
        let size = SIMD3(Float(box.size.x), Float(box.size.y), Float(box.size.z))
        var p = low + size / 2
        for side in sides { p[side.axis] = low[side.axis] + (side.isMax ? size[side.axis] : 0) }
        return p
    }

    private func project(_ p: SIMD3<Float>) -> CGPoint {
        let q = scene.projectPoint(SCNVector3(p))
        return CGPoint(x: CGFloat(q.x), y: CGFloat(q.y))
    }

    @objc private func place() {
        guard box != nil, bounds.width > 0, let camera = scene.pointOfView else { return }
        let shown = camera.presentation // where it is during an animation
        let eye = shown.simdWorldPosition, front = shown.simdWorldFront
        for i in handles.indices {
            let p = point(handles[i].sides), depth = simd_dot(p - eye, front)
            handles[i].depth = depth
            handles[i].isVisible = depth > 0.2
            handles[i].view.isHidden = depth <= 0.2
            guard depth > 0.2 else { continue }
            handles[i].center = project(p)
            handles[i].view.center = handles[i].center
            // Dots on the far sides are faint, so it's clear which one is in front.
            let isFar = handles[i].sides.count == 1 && simd_dot(handles[i].sides[0].outward, eye - p) < 0
            handles[i].view.alpha = isFar ? 0.45 : 1
        }
    }

    /// The closest handle within reach. Where some overlap, the one in front wins.
    private func handle(at point: CGPoint) -> Int? {
        func distance(_ i: Int) -> Double { hypot(handles[i].center.x - point.x, handles[i].center.y - point.y) }
        let near = handles.indices.filter { handles[$0].isVisible && distance($0) <= reach }
        guard let closest = near.min(by: { distance($0) < distance($1) }) else { return nil }
        return near.filter { distance($0) < distance(closest) + 6 }.min { handles[$0].depth < handles[$1].depth }
    }

    /// Everything else goes through to the 3D view.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { !isHidden && handle(at: point) != nil }

    private func ray(at p: CGPoint) -> (start: SIMD3<Float>, direction: SIMD3<Float>) {
        let near = SIMD3<Float>(scene.unprojectPoint(SCNVector3(Float(p.x), Float(p.y), 0)))
        let far = SIMD3<Float>(scene.unprojectPoint(SCNVector3(Float(p.x), Float(p.y), 1)))
        return (near, simd_normalize(far - near))
    }

    @objc private func dragged(_ gesture: UIGestureRecognizer) {
        let finger = gesture.location(in: self)
        switch gesture.state {
        case .began:
            guard let i = handle(at: finger), let box else { return }
            touched = (i, finger)
            handles[i].view.transform = CGAffineTransform(scaleX: 1.4, y: 1.4)
            // Touching a dot is enough to choose its side for the buttons.
            if handles[i].sides.count == 1 { onDrag?(BoxDrag(start: box, side: handles[i].sides[0], blocks: 0)) }
        case .changed:
            guard let touched, let box else { return }
            if drag == nil {
                let move = CGVector(dx: finger.x - touched.at.x, dy: finger.y - touched.at.y)
                guard hypot(move.dx, move.dy) > 8 else { return }
                let sides = handles[touched.handle].sides, p = point(sides)
                guard let side = sides.count == 1 ? sides[0] : bestSide(of: sides, at: p, for: move),
                      let from = distance(along: side.outward, from: p, closestTo: ray(at: touched.at)) else { return }
                drag = (box, side, p, from)
            }
            guard let drag, let now = distance(along: drag.side.outward, from: drag.point, closestTo: ray(at: finger)) else { return }
            onDrag?(BoxDrag(start: drag.start, side: drag.side, blocks: Int(max(-1000, min(1000, now - drag.from)).rounded())))
        default: finish()
        }
    }

    private func finish() {
        if let touched { handles[touched.handle].view.transform = .identity }
        touched = nil
        drag = nil
        onDrag?(nil)
    }

    /// The side whose direction on screen is closest to the finger's.
    private func bestSide(of sides: [Side], at p: SIMD3<Float>, for move: CGVector) -> Side? {
        let start = project(p)
        let paths = sides.map { side in
            let end = project(p + side.outward * 0.5)
            return (side: side, x: end.x - start.x, y: end.y - start.y, length: hypot(end.x - start.x, end.y - start.y))
        }
        // Skips a side that points almost straight at the camera.
        let longest = paths.map(\.length).max() ?? 0
        return paths.filter { $0.length > longest * 0.15 && $0.length > 0 }
            .max { abs($0.x * move.dx + $0.y * move.dy) / $0.length < abs($1.x * move.dx + $1.y * move.dy) / $1.length }?.side
    }
}
