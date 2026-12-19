import Foundation

/// Expression-editing helpers used by keypad UIs. Pure functions so they're unit-testable.
public enum Editing {
    static let operatorChars: Set<Character> = ["+", "-", "*", "/", "%", "^", "&", "|", "<", ">", "~", "×", "÷", "−", "("]

    /// True when typed text should continue from the previous result (an operator) rather than start fresh.
    public static func continuesResult(_ text: String) -> Bool {
        guard let c = text.first else { return false }
        return ["+", "-", "*", "/", "%", "^", "!", "&", "|", "<", ">", "×", "÷", "−"].contains(c)
    }

    /// The expression an operator continues from after "=".
    public static func continuation(_ policy: Continuation, expr: String, ans: String?) -> String {
        switch policy {
        case .result: ans.map { $0.hasPrefix("-") ? "(\($0))" : $0 } ?? "(\(expr))"
        case .symbol(let s): s
        case .expression: "(\(expr))"
        }
    }

    /// ± : flip the sign of the number being typed (the trailing operand).
    ///   "12" → "-12", "-12" → "12", "5+3" → "5-3", "5-3" → "5+3", "2*3" → "2*-3", "(1+2)" → "-((1+2))"
    public static func toggleSign(_ expr: String) -> String {
        var s = expr
        if s.isEmpty { return "-" }
        if let last = s.last, last == ")" || last == "%" || last == "!" {
            if s.hasPrefix("-("), s.hasSuffix(")") { return String(s.dropFirst(2).dropLast()) }
            return "-(\(s))"
        }
        // Trailing operand: letters/digits/point (covers hex digits and names like "ans").
        var i = s.endIndex
        while i > s.startIndex {
            let p = s.index(before: i)
            guard s[p].isLetter || s[p].isNumber || s[p] == "." else { break }
            i = p
        }
        let prefix = s[s.startIndex..<i]
        func isUnaryPosition(_ before: Substring) -> Bool {
            guard let c = before.last else { return true }
            return operatorChars.contains(c)
        }
        if let sign = prefix.last, sign == "-" || sign == "−" {
            let before = prefix.dropLast()
            if isUnaryPosition(before) {
                s.remove(at: s.index(before: i))           // "-12" → "12", "2*-3" → "2*3"
            } else {
                s.replaceSubrange(s.index(before: i)..<i, with: "+") // "5-3" → "5+3"
            }
        } else if let sign = prefix.last, sign == "+", !isUnaryPosition(prefix.dropLast()) {
            s.replaceSubrange(s.index(before: i)..<i, with: "-")     // "5+3" → "5-3"
        } else {
            s.insert("-", at: i)                                     // "12" → "-12", "2*3" → "2*-3"
        }
        return s
    }
}
