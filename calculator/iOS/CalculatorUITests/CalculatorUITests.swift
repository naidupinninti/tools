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

    /// Pick a calculator type from the top-right menu.
    func mode(_ name: String) {
        app.buttons["modeMenu"].tap()
        app.buttons[name].firstMatch.tap()
    }
    func keys(_ labels: String...) { labels.forEach { app.buttons["key.\($0)"].tap() } }
    func expectText(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 3), "missing \(text)", file: file, line: line)
    }

    func testBasic() {
        mode("Basic")
        keys("1", "2", "+", "3", "=")
        expectText("15")
        keys("×", "2", "=")          // continues from the result
        expectText("30")
        keys("AC", "5", "0", "%", "=")
        expectText("0.5")
        keys("AC", "5", "÷", "0", "=")
        expectText("Error: Division by zero")   // VoiceOver label of the error line
    }

    func testScientific() {
        mode("Scientific")
        keys("sin", "3", "0", ")", "+", "2", "xʸ", "3", "=")
        expectText("8.5")
    }

    func testFinancial() {
        mode("Financial")
        expectText("867.82")
    }

    func testProgrammer() {
        mode("Programmer")
        keys("2", "5", "5", "=")
        expectText("FF")
    }

    func testUnits() {
        mode("Unit Converter")
        expectText("0.6213711922 mi")
    }

    func testPreferencesPersistAcrossRelaunch() {
        mode("Programmer")
        app.buttons["modeMenu"].tap()
        app.buttons["Add to Favorites"].tap()
        app.terminate()

        app.launchArguments = []
        app.launch()
        XCTAssertEqual(app.staticTexts["modeName"].label, "Programmer")
        app.buttons["modeMenu"].tap()
        XCTAssertTrue(app.buttons["Remove from Favorites"].waitForExistence(timeout: 3))
    }
}
