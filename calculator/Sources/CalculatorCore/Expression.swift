import Foundation

/// Hand-written tokenizer + recursive-descent parser. Produces an AST; nothing is ever executed
/// except the fixed operator/function table in the evaluators below.
public indirect enum Expr: Equatable, Sendable {
    case number(String)
    case ident(String)
    case unary(Character, Expr)
    case binary(Character, Expr, Expr)
    case call(String, [Expr])
    case factorial(Expr)
    /// Postfix percent: x% = x / 100.
    case percent(Expr)
}

enum Token: Equatable {
    case number(String), ident(String), op(Character), lparen, rparen, comma
}

let maxExpressionLength = 500

func tokenize(_ src: String) throws -> [Token] {
    guard src.count <= maxExpressionLength else { throw CalcError("Expression too long") }
    var out: [Token] = []
    let chars = Array(src)
    var i = 0
    while i < chars.count {
        let c = chars[i]
        if c.isWhitespace { i += 1; continue }
        switch c {
        case "(": out.append(.lparen); i += 1; continue
        case ")": out.append(.rparen); i += 1; continue
        case ",": out.append(.comma); i += 1; continue
        case "+", "-", "*", "/", "%", "^", "!": out.append(.op(c)); i += 1; continue
        case "×": out.append(.op("*")); i += 1; continue
        case "÷": out.append(.op("/")); i += 1; continue
        case "−": out.append(.op("-")); i += 1; continue
        case "π": out.append(.ident("pi")); i += 1; continue
        case "√": out.append(.ident("sqrt")); i += 1; continue
        default: break
        }
        if c.isASCII && (c.isNumber || c == ".") {
            var j = i, dots = 0
            while j < chars.count, chars[j].isASCII, chars[j].isNumber || chars[j] == "." {
                if chars[j] == "." { dots += 1 }
                j += 1
            }
            let lit = String(chars[i..<j])
            guard dots <= 1, lit != "." else { throw CalcError("Invalid number \"\(lit)\"") }
            out.append(.number(lit)); i = j; continue
        }
        if c.isASCII && c.isLetter {
            var j = i
            while j < chars.count, chars[j].isASCII, chars[j].isLetter || chars[j].isNumber { j += 1 }
            out.append(.ident(String(chars[i..<j]).lowercased())); i = j; continue
        }
        throw CalcError("Unexpected \"\(c)\"")
    }
    return out
}

/// `percentIsPostfix`: `%` means percent (50% = 0.5) instead of modulo.
public func parseExpression(_ src: String, percentIsPostfix: Bool = false) throws -> Expr {
    var p = Parser(tokens: try tokenize(src), percentIsPostfix: percentIsPostfix)
    guard !p.tokens.isEmpty else { throw CalcError("Enter an expression") }
    let e = try p.additive()
    guard p.pos == p.tokens.count else {
        throw CalcError(p.tokens[p.pos] == .rparen ? "Unbalanced )" : "Invalid expression")
    }
    return e
}

struct Parser {
    let tokens: [Token]
    var percentIsPostfix = false
    var pos = 0
    var depth = 0

    var peek: Token? { pos < tokens.count ? tokens[pos] : nil }

    mutating func next() throws -> Token {
        guard pos < tokens.count else { throw CalcError("Incomplete expression") }
        defer { pos += 1 }
        return tokens[pos]
    }

    // additive := multiplicative (('+'|'-') multiplicative)*
    mutating func additive() throws -> Expr {
        var lhs = try multiplicative()
        while case .op(let o)? = peek, o == "+" || o == "-" {
            pos += 1
            lhs = .binary(o, lhs, try multiplicative())
        }
        return lhs
    }

    // multiplicative := unary (('*'|'/'|'%') unary | <implicit ×> unary)*
    mutating func multiplicative() throws -> Expr {
        var lhs = try unary()
        while true {
            if case .op(let o)? = peek, o == "*" || o == "/" || (o == "%" && !percentIsPostfix) {
                pos += 1
                lhs = .binary(o, lhs, try unary())
            } else if let t = peek, t == .lparen || { if case .ident = t { return true }; if case .number = t { return true }; return false }() {
                // Implicit multiplication: 2(3+1), 2pi, (1+1)(2), 3sin(30)
                lhs = .binary("*", lhs, try unary())
            } else {
                return lhs
            }
        }
    }

    // unary := ('-'|'+') unary | power
    mutating func unary() throws -> Expr {
        if case .op(let o)? = peek, o == "-" || o == "+" {
            pos += 1
            let operand = try unary()
            return o == "-" ? .unary("-", operand) : operand
        }
        return try power()
    }

    // power := postfix ('^' unary)?   (right-associative; -2^2 = -4, 2^-1 = 0.5)
    mutating func power() throws -> Expr {
        let base = try postfix()
        if case .op("^")? = peek {
            pos += 1
            return .binary("^", base, try unary())
        }
        return base
    }

    // postfix := primary ('!' | '%')*     ('%' only when percentIsPostfix)
    mutating func postfix() throws -> Expr {
        var e = try primary()
        while case .op(let o)? = peek, o == "!" || (o == "%" && percentIsPostfix) {
            pos += 1
            e = o == "!" ? .factorial(e) : .percent(e)
        }
        return e
    }

    mutating func primary() throws -> Expr {
        depth += 1
        defer { depth -= 1 }
        guard depth < 100 else { throw CalcError("Expression nested too deeply") }
        switch try next() {
        case .number(let n): return .number(n)
        case .ident(let name):
            if peek == .lparen {
                pos += 1
                var args: [Expr] = []
                if peek != .rparen {
                    args.append(try additive())
                    while peek == .comma { pos += 1; args.append(try additive()) }
                }
                guard (try? next()) == .rparen else { throw CalcError("Missing )") }
                return .call(name, args)
            }
            return .ident(name)
        case .lparen:
            let e = try additive()
            guard (try? next()) == .rparen else { throw CalcError("Missing )") }
            return e
        default:
            throw CalcError("Invalid expression")
        }
    }
}
