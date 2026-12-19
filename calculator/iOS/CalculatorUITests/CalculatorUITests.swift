import XCTest

/// End-to-end on the iPhone simulator: every mode, sample calculations, and persistence across relaunch.
final class CalculatorUITests: XCTestCase {
    var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["--reset-prefs"]
        app.launch()
    }

    func mode(_ id: String) { app.buttons["mode.\(id)"].tap() }
    func keys(_ labels: String...) { labels.forEach { app.buttons["key.\($0)"].tap() } }
    func expectText(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 3), "missing \(text)", file: file, line: line)
    }

    func testBasic() {
        mode("basic")
        keys("1", "2", "+", "3", "=")
        expectText("15")
        keys("C", "5", "÷", "0", "=")
        expectText("Division by zero")
    }

    func testScientific() {
        mode("scientific")
        keys("sin", "3", "0", ")", "+", "2", "xʸ", "3", "=")
        expectText("8.5")
    }

    func testFinancial() {
        mode("financial")
        expectText("867.82")
    }

    func testProgrammer() {
        mode("programmer")
        keys("2", "5", "5", "=")
        expectText("FF")
    }

    func testUnits() {
        mode("units")
        expectText("0.6213711922 mi")
    }

    func testPreferencesPersistAcrossRelaunch() {
        mode("programmer")
        app.buttons["favorite"].tap()
        app.terminate()

        app.launchArguments = []
        app.launch()
        XCTAssertTrue(app.navigationBars["Programmer"].waitForExistence(timeout: 3))
        XCTAssertEqual(app.buttons["favorite"].label, "Remove Programmer from favorites")
    }
}
