/**
 * `sdkJson` writes a tool's structured answer as the Python server's `pydantic_core.to_json` does.
 * Each expected text below was written by `to_json` (pydantic-core 2.50.5).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { sdkJson } = await import('../dist/mcp/sdkjson.js');
const { parseJsonIntLimited } = await import('../dist/pyjson.js');

// [the value as JSON, the indent, what `to_json` wrote]
const CASES = [
  ["[0.0,-0.0,1.0,2.5,-3,1e15,1e16,1.5e22,0.00001,0.000001,1.25e-7,5e-324,9007199254740993]", null, "[0.0,-0.0,1.0,2.5,-3,1000000000000000.0,1e+16,1.5e+22,0.00001,1e-6,1.25e-7,5e-324,9007199254740993]"],
  ["[0.0,-0.0,1.0,2.5,-3,1e15,1e16,1.5e22,0.00001,0.000001,1.25e-7,5e-324,9007199254740993]", 2, "[\n  0.0,\n  -0.0,\n  1.0,\n  2.5,\n  -3,\n  1000000000000000.0,\n  1e+16,\n  1.5e+22,\n  0.00001,\n  1e-6,\n  1.25e-7,\n  5e-324,\n  9007199254740993\n]"],
  ["{\"b\":1,\"a\":{\"__proto__\":[],\"2\":{},\"1\":[true,false,null]}}", null, "{\"b\":1,\"a\":{\"__proto__\":[],\"2\":{},\"1\":[true,false,null]}}"],
  ["{\"b\":1,\"a\":{\"__proto__\":[],\"2\":{},\"1\":[true,false,null]}}", 2, "{\n  \"b\": 1,\n  \"a\": {\n    \"__proto__\": [],\n    \"2\": {},\n    \"1\": [\n      true,\n      false,\n      null\n    ]\n  }\n}"],
  ["\"q\\\"\\\\/\\b\\f\\n\\r\\t\\u0001\\u001f\\u007f\\u2028\u00e9 \u0e01\ud83d\ude00\"", null, "\"q\\\"\\\\/\\b\\f\\n\\r\\t\\u0001\\u001f\u007f\u2028\u00e9 \u0e01\ud83d\ude00\""],
  ["\"q\\\"\\\\/\\b\\f\\n\\r\\t\\u0001\\u001f\\u007f\\u2028\u00e9 \u0e01\ud83d\ude00\"", 2, "\"q\\\"\\\\/\\b\\f\\n\\r\\t\\u0001\\u001f\u007f\u2028\u00e9 \u0e01\ud83d\ude00\""],
  ["[]", null, "[]"],
  ["[]", 2, "[]"],
  ["{}", null, "{}"],
  ["{}", 2, "{}"],
  ["[[]]", null, "[[]]"],
  ["[[]]", 2, "[\n  []\n]"],
];

test('a value is written as pydantic-core writes it, compact and indented', () => {
  for (const [text, indent, expected] of CASES) {
    assert.equal(sdkJson(parseJsonIntLimited(text), indent), expected, `${text} indent ${indent}`);
  }
});
