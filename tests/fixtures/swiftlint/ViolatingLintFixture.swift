import Foundation

struct ViolatingLintFixture {
    let value: Int

    func risky() -> Any {
        let forced = value as! Int
        return forced
    }
}

func badCast(_ x: Any) -> Int {
    return x as! Int
}
