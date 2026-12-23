import SwiftUI

/// The notch at any size: square to the top edge of the screen with small hollow corners, round below.
struct NotchShape: Shape {
    var radius: Double
    static let hollow = 7.0

    func path(in rect: CGRect) -> Path {
        let r = min(radius, rect.width / 2, rect.height), h = NotchShape.hollow
        let body = UnevenRoundedRectangle(bottomLeadingRadius: r, bottomTrailingRadius: r, style: .continuous).path(in: rect)
        var path = Path()
        for (x, out) in [(rect.minX, -h), (rect.maxX, h)] {
            path.move(to: CGPoint(x: x + out, y: rect.minY))
            path.addQuadCurve(to: CGPoint(x: x, y: rect.minY + h), control: CGPoint(x: x, y: rect.minY))
            path.addLine(to: CGPoint(x: x - out, y: rect.minY + h))
            path.addLine(to: CGPoint(x: x - out, y: rect.minY))
            path.closeSubpath()
        }
        path = path.union(body)
        return path
    }
}
