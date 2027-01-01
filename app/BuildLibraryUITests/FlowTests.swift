import XCTest

/// Opens a world, chooses an area on the map, trims it in 3D and saves it. Needs TEST_WORLD: a .mcworld file.
@MainActor final class FlowTests: XCTestCase {
    func testWorldToLibrary() throws {
        let world = try XCTUnwrap(ProcessInfo.processInfo.environment["TEST_WORLD"])
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["OPEN_FILE"] = world
        app.launchEnvironment["COPY_PACK_TO"] = ProcessInfo.processInfo.environment["COPY_PACK_TO"]
        app.launch()

        let select = app.buttons["Select a Build"]
        XCTAssert(select.waitForExistence(timeout: 20))
        sleep(3)
        shot("1-map")
        app.otherElements["Map"].firstMatch.pinch(withScale: 2.5, velocity: 2)
        select.tap()
        let size = app.staticTexts["boxSize"]
        XCTAssert(size.waitForExistence(timeout: 5))
        let before = size.label
        let corner = app.otherElements["Southeast corner"].firstMatch
        corner.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: corner.coordinate(withNormalizedOffset: .init(dx: 1.5, dy: 2)))
        XCTAssertNotEqual(size.label, before)
        shot("2-selected")

        app.buttons["View in 3D"].tap()
        let box = app.staticTexts["size"]
        XCTAssert(box.waitForExistence(timeout: 10))
        let loading = app.staticTexts["Loading Minecraft textures…"]
        _ = loading.waitForExistence(timeout: 3)
        XCTAssert(loading.waitForNonExistence(timeout: 60))
        sleep(2)
        shot("3-editor")
        let full = box.label
        app.buttons["Bottom"].tap()
        for _ in 0..<3 { app.steppers.buttons.element(boundBy: 1).tap() }
        XCTAssertNotEqual(box.label, full)
        app.otherElements["3D view"].firstMatch.swipeLeft()
        sleep(2)
        shot("4-trimmed")

        // Drags the box itself: a dot moves its side, a corner slides along the edge it's dragged on.
        func height() -> Int { box.label.split(separator: " ").compactMap { Int($0) }[1] }
        func drag(_ handle: String, dy: Double) {
            let start = app.otherElements[handle].firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
            start.press(forDuration: 0.1, thenDragTo: start.withOffset(.init(dx: 0, dy: dy)), withVelocity: .slow, thenHoldForDuration: 0.3)
        }
        let trimmed = height()
        drag("Top handle", dy: -60)
        let raised = height()
        XCTAssertGreaterThan(raised, trimmed)
        drag("Top southeast corner", dy: 40)
        XCTAssertLessThan(height(), raised)
        let lowered = height()
        drag("Bottom southeast corner", dy: 40)
        XCTAssertGreaterThan(height(), lowered)
        sleep(2)
        shot("4a-dragged")
        app.buttons["Hide Box"].tap()
        XCTAssertFalse(app.otherElements["Top handle"].exists)
        app.buttons["Up to Layer"].tap()
        for _ in 0..<4 { app.steppers.buttons.element(boundBy: 1).tap() }
        app.buttons["Walk Through"].tap()
        sleep(2)
        shot("4b-hidden")
        app.buttons["Stop Walking"].tap()
        app.buttons["Show Box"].tap()
        // The view follows when the box gets much smaller.
        func offCenter() -> Double {
            let middle = (app.otherElements["Top northwest corner"].firstMatch.frame.midY + app.otherElements["Bottom southeast corner"].firstMatch.frame.midY) / 2
            return abs(middle - app.otherElements["3D view"].firstMatch.frame.midY)
        }
        app.buttons["Focus"].tap()
        sleep(1)
        XCTAssertLessThan(offCenter(), 60)
        shot("4c-focused")
        app.buttons["Bottom"].tap()
        for _ in 0..<(height() - 11) { app.steppers.buttons.element(boundBy: 0).tap() }
        sleep(2)
        XCTAssertLessThan(offCenter(), 60)
        shot("4d-closer")

        app.navigationBars.buttons["Save"].tap()
        let name = app.textFields["Name"]
        XCTAssert(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Test Build")
        shot("5-save")
        app.navigationBars["Save Build"].buttons["Save"].tap()
        XCTAssert(app.navigationBars.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Test Build'")).firstMatch.waitForExistence(timeout: 10))
        sleep(2)
        shot("6-build")
        app.buttons["Up to Layer"].tap()
        for _ in 0..<2 { app.steppers.buttons.element(boundBy: 1).tap() }
        XCTAssertEqual(app.staticTexts["layer"].label.prefix(4), "3 of")
        sleep(2)
        shot("6a-layers")
        app.buttons["All"].tap()
        app.buttons["Walk Through"].tap()
        let stick = app.otherElements["Move"].firstMatch
        stick.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: stick.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0)), withVelocity: .default, thenHoldForDuration: 1.5)
        shot("6b-walk")
        let view = app.otherElements["3D view"].firstMatch
        view.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.4))
            .press(forDuration: 0.05, thenDragTo: view.coordinate(withNormalizedOffset: .init(dx: 0.6, dy: 0.45)))
        sleep(1)
        shot("6c-look")
        let fly = app.otherElements["Turn and fly"].firstMatch
        fly.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: fly.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0)), withVelocity: .default, thenHoldForDuration: 1)
        shot("6d-fly")
        app.buttons["Stop Walking"].tap()
        app.buttons["Materials"].tap()
        XCTAssert(app.staticTexts["Blocks to place"].waitForExistence(timeout: 40))
        shot("6e-materials")
        app.buttons["Close"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssert(app.staticTexts["Houses"].waitForExistence(timeout: 5))
        shot("7-library")

        app.buttons["Add to Minecraft"].tap()
        let make = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Make Pack'")).firstMatch
        XCTAssert(make.waitForExistence(timeout: 5))
        shot("8-export")
        make.tap()
        let isDone = app.buttons["Open in Minecraft"].waitForExistence(timeout: 60)
        if !isDone { shot("9-failed") }
        XCTAssert(isDone, app.alerts.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: ": "))
        shot("9-pack")
        app.buttons["Close"].tap()

        // Deleting a world leaves the builds alone.
        let row = app.cells.containing(NSPredicate(format: "label CONTAINS 'bytes' OR label CONTAINS 'kB' OR label CONTAINS 'MB'")).firstMatch
        XCTAssert(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        app.buttons["Delete"].firstMatch.tap()
        app.buttons["Delete"].firstMatch.tap()
        XCTAssert(app.staticTexts["Houses"].waitForExistence(timeout: 5))
    }

    /// Needs TEST_CONTAINER: a .mcstructure file that is a single container with items in it.
    func testOpensContainer() throws {
        let file = try XCTUnwrap(ProcessInfo.processInfo.environment["TEST_CONTAINER"])
        let app = XCUIApplication()
        app.launchEnvironment["OPEN_FILE"] = file
        app.launch()
        let view = app.otherElements["3D view"].firstMatch
        XCTAssert(view.waitForExistence(timeout: 20))
        sleep(6)
        shot("a-container")
        view.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).tap()
        XCTAssert(app.staticTexts["Items"].waitForExistence(timeout: 10))
        sleep(4)
        shot("b-inside")
        app.buttons["Done"].tap()
        app.buttons["Materials"].tap()
        XCTAssert(app.staticTexts["Items inside containers"].waitForExistence(timeout: 40))
        shot("c-materials")
    }

    /// Needs no world: opens the build that comes with the app, lists its materials and makes a pack.
    func testSampleBuild() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let hut = app.staticTexts["Starter Hut"].firstMatch
        XCTAssert(app.buttons["Add to Minecraft"].waitForExistence(timeout: 20))
        for _ in 0..<6 where !hut.isHittable { app.swipeUp() }
        hut.tap()
        XCTAssert(app.buttons["Materials"].waitForExistence(timeout: 10))
        sleep(8)
        shot("sample-build")
        app.buttons["Materials"].tap()
        XCTAssert(app.staticTexts["Blocks to place"].waitForExistence(timeout: 40))
        shot("sample-materials")
        app.buttons["Close"].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Add to Minecraft"].tap()
        let switchOn = app.switches.matching(NSPredicate(format: "label CONTAINS 'Starter Hut'")).firstMatch
        XCTAssert(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Make Pack'")).firstMatch.waitForExistence(timeout: 5))
        for _ in 0..<6 where !switchOn.isHittable { app.swipeUp() }
        if switchOn.value as? String == "0" { switchOn.switches.firstMatch.tap() }
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Make Pack'")).firstMatch.tap()
        XCTAssert(app.buttons["Open in Minecraft"].waitForExistence(timeout: 60))
        shot("sample-pack")
    }

    private func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
