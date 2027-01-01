import simd

/// One side of a box of blocks.
public enum Side: String, CaseIterable, Identifiable, Sendable {
    case top = "Top", bottom = "Bottom", north = "North", south = "South", west = "West", east = "East"
    public var id: Self { self }

    /// 0 for x, 1 for y, 2 for z.
    public var axis: Int {
        switch self {
        case .west, .east: 0
        case .bottom, .top: 1
        case .north, .south: 2
        }
    }
    /// Whether it is on the side where coordinates are highest.
    public var isMax: Bool { self == .top || self == .south || self == .east }
    /// Points away from the box.
    public var outward: SIMD3<Float> {
        var v = SIMD3<Float>.zero
        v[axis] = isMax ? 1 : -1
        return v
    }
}

public struct BoxLimits: Sendable {
    public let size: Vec, volume: Int, heights: ClosedRange<Int>
    public init(size: Vec, volume: Int, heights: ClosedRange<Int>) { self.size = size; self.volume = volume; self.heights = heights }
}

extension Region {
    /// Moves a side out by `n` blocks, or in if negative, stopping where the limits are reached.
    public func moving(_ side: Side, by n: Int, limits: BoxLimits) -> Region {
        let (now, others, most) = switch side.axis {
        case 0: (size.x, size.y * size.z, limits.size.x)
        case 1: (size.y, size.x * size.z, limits.size.y)
        default: (size.z, size.x * size.y, limits.size.z)
        }
        var room = Swift.min(most, limits.volume / others) - now
        if side == .top { room = Swift.min(room, limits.heights.upperBound - max.y) }
        if side == .bottom { room = Swift.min(room, min.y - limits.heights.lowerBound) }
        let n = Swift.max(1 - now, Swift.min(n, Swift.max(0, room)))
        var r = self
        switch side {
        case .top: r.max.y += n
        case .bottom: r.min.y -= n
        case .north: r.min.z -= n
        case .south: r.max.z += n
        case .west: r.min.x -= n
        case .east: r.max.x += n
        }
        return r
    }
}

/// How far along a line (from `point` toward the unit vector `direction`) comes closest to a ray, such as the one under a finger.
/// Nil if they are nearly parallel or meet behind the ray's start.
public func distance(along direction: SIMD3<Float>, from point: SIMD3<Float>, closestTo ray: (start: SIMD3<Float>, direction: SIMD3<Float>)) -> Float? {
    let between = point - ray.start
    let b = dot(direction, ray.direction), d = dot(direction, between), e = dot(ray.direction, between)
    let slant = 1 - b * b
    guard slant > 0.01, (e - b * d) / slant > 0 else { return nil }
    return (b * e - d) / slant
}

/// How far back a camera looking at the middle of a box must be to see all of it.
/// `tangents` are half the view's width and height at a distance of one block.
public func viewingDistance(size: SIMD3<Float>, right: SIMD3<Float>, up: SIMD3<Float>, front: SIMD3<Float>, tangents: SIMD2<Float>) -> Float {
    var distance: Float = 0
    for i in 0..<8 {
        let corner = size / 2 * SIMD3(i & 1 == 0 ? -1 : 1, i & 2 == 0 ? -1 : 1, i & 4 == 0 ? -1 : 1)
        let needed = max(abs(dot(corner, right)) / tangents.x, abs(dot(corner, up)) / tangents.y)
        distance = max(distance, needed - dot(corner, front))
    }
    return distance
}
