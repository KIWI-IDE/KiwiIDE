import { describe, expect, it } from "vitest";
import { encodePolyglotTestTargetId, findPolyglotTestTargets } from "../src/language/polyglot-tests";

function decodeTarget(id: string) {
  expect(id.startsWith("kiwi-test:")).toBe(true);
  return JSON.parse(Buffer.from(id.slice(10), "base64url").toString("utf8"));
}

describe("polyglot test target discovery for editor gutter icons", () => {
  it("finds Python pytest/unittest classes and functions with encoded selectors", () => {
    const source = [
      "import unittest",
      "",
      "class TestMath(unittest.TestCase):",
      "    def test_add(self):",
      "        assert 1 + 1 == 2",
      "",
      "async def test_standalone():",
      "    assert True",
    ].join("\n");

    const targets = findPolyglotTestTargets("python", source, "tests/test_math.py");
    expect(targets).toHaveLength(3);
    expect(targets[0]).toMatchObject({ line: 3, kind: "class", label: "TestMath" });
    expect(decodeTarget(targets[0].id)).toEqual({ file: "tests/test_math.py", classType: "TestMath" });
    expect(targets[1]).toMatchObject({ line: 4, kind: "method", label: "test_add" });
    expect(decodeTarget(targets[1].id)).toEqual({ file: "tests/test_math.py", classType: "TestMath", name: "test_add" });
    expect(targets[2]).toMatchObject({ line: 7, kind: "method", label: "test_standalone" });
    expect(decodeTarget(targets[2].id)).toEqual({ file: "tests/test_math.py", name: "test_standalone" });
  });

  it("finds Go Test functions in *_test.go files", () => {
    const source = [
      "package calc",
      "import \"testing\"",
      "// func TestIgnored(t *testing.T) {}",
      "func TestAdd(t *testing.T) {",
      "}",
    ].join("\n");

    const targets = findPolyglotTestTargets("go", source, "calc/calc_test.go");
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ line: 4, kind: "method", label: "TestAdd" });
    expect(decodeTarget(targets[0].id)).toEqual({ file: "calc/calc_test.go", name: "TestAdd" });
  });

  it("finds Rust #[test] and async test attributes", () => {
    const source = [
      "#[cfg(test)]",
      "mod tests {",
      "  #[test]",
      "  fn adds_numbers() {}",
      "  #[tokio::test]",
      "  #[ignore]",
      "  async fn fetches_async() {}",
      "}",
    ].join("\n");

    const targets = findPolyglotTestTargets("rust", source, "src/lib.rs");
    expect(targets.map((t) => [t.line, t.label])).toEqual([
      [4, "adds_numbers"],
      [7, "fetches_async"],
    ]);
    expect(decodeTarget(targets[1].id)).toEqual({ file: "src/lib.rs", name: "fetches_async" });
  });

  it("finds TypeScript/JavaScript describe/it/test suites", () => {
    const source = [
      "describe('Calculator', () => {",
      "  it('adds two numbers', () => {});",
      "  test.concurrent('handles async', async () => {});",
      "});",
    ].join("\n");

    const targets = findPolyglotTestTargets("typescript", source, "src/calc.test.ts");
    expect(targets).toHaveLength(3);
    expect(targets[0]).toMatchObject({ line: 1, kind: "class", label: "Calculator" });
    expect(targets[1]).toMatchObject({ line: 2, kind: "method", label: "adds two numbers" });
    expect(targets[2]).toMatchObject({ line: 3, kind: "method", label: "handles async" });
  });

  it("finds C# xUnit/NUnit tests and standalone Kotlin @Test functions", () => {
    const cs = "[Fact]\npublic void ComputesSum() {}";
    expect(findPolyglotTestTargets("csharp", cs, "MathTests.cs")).toEqual([
      { line: 2, kind: "method", label: "ComputesSum", id: encodePolyglotTestTargetId({ file: "MathTests.cs", name: "ComputesSum" }) },
    ]);

    const kt = "@Test\nfun verifiesGreeting() {}";
    expect(findPolyglotTestTargets("kotlin", kt, "GreetingTest.kt")).toHaveLength(1);
    expect(findPolyglotTestTargets("kotlin", kt, "GreetingTest.kt", "Gradle")).toEqual([]);
  });
});
