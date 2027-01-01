import Foundation

/// A pack version that is newer than any made earlier, and than the builds on GitHub (1.0.x), so Minecraft replaces the old pack.
/// Every part stays under 65,536: Minecraft refused a pack whose last number was in the millions.
public func packVersion(at date: Date) -> [Int] {
    let seconds = max(0, Int(date.timeIntervalSince1970) - 1_767_225_600) // since January 1, 2026
    return [1, 1 + seconds / 86_400, seconds % 86_400 / 2]
}
