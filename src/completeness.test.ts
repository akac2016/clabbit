import test from "node:test";
import assert from "node:assert/strict";
import { computeCompleteness, extractWithFastino } from "./completeness";

test("returns 5/5 when all fields are present", () => {
  const result = computeCompleteness({
    platform: "iOS 18",
    location: "Checkout page",
    steps: "Open cart and tap Pay",
    expected: "Payment sheet opens",
    actual: "App freezes"
  });

  assert.equal(result.score, 5);
  assert.deepEqual(result.missing, []);
});

test("returns partial score and missing fields when some fields are absent", () => {
  const result = computeCompleteness({
    platform: "Web",
    steps: "Click submit",
    actual: "Nothing happens"
  });

  assert.equal(result.score, 3);
  assert.deepEqual(result.missing, ["location", "expected"]);
});

test("treats empty/whitespace fields as missing", () => {
  const result = computeCompleteness({
    platform: "  ",
    location: "",
    steps: "\n",
    expected: "Should save",
    actual: "Did not save"
  });

  assert.equal(result.score, 2);
  assert.deepEqual(result.missing, ["platform", "location", "steps"]);
});

test("extractWithFastino uses Pioneer inference entities when available", async () => {
  const result = await extractWithFastino("bug: crashes after login", {
    endpoint: "https://api.pioneer.ai/inference",
    apiKey: "test-key",
    modelId: "model_123",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          entities: [
            { label: "platform", text: "iOS" },
            { label: "location", text: "Login screen" },
            { label: "steps", text: "Open app and sign in" },
            { label: "expected", text: "User lands on home" },
            { label: "actual", text: "App crashes" },
            { label: "is_bug_report", text: "true" }
          ]
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" }
        }
      )
  });

  assert.equal(result.normalized.platform, "iOS");
  assert.equal(result.normalized.actual, "App crashes");
  assert.deepEqual(result.entities, [
    { name: "platform", value: "iOS" },
    { name: "location", value: "Login screen" },
    { name: "steps", value: "Open app and sign in" },
    { name: "expected", value: "User lands on home" },
    { name: "actual", value: "App crashes" },
    { name: "is_bug_report", value: "true" }
  ]);
});

test("extractWithFastino supports base model endpoint without modelId", async () => {
  let capturedBody = "";

  const result = await extractWithFastino("On iPhone 15, checkout crashes when I hit Pay.", {
    endpoint: "https://api.pioneer.ai/gliner-2",
    apiKey: "test-key",
    fetchImpl: async (_input, init) => {
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          entities: [
            { label: "platform", text: "iPhone 15" },
            { label: "location", text: "checkout" },
            { label: "actual", text: "crashes when I hit Pay" }
          ]
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" }
        }
      );
    }
  });

  assert.equal(result.normalized.platform, "iPhone 15");
  assert.equal(result.normalized.location, "checkout");
  assert.equal(result.normalized.actual, "crashes when I hit Pay");
  assert.equal(capturedBody.includes("\"model_id\""), false);
});

test("extractWithFastino parses Pioneer result.entities object arrays", async () => {
  const result = await extractWithFastino("On iPhone 15, checkout crashes when I hit Pay after update.", {
    endpoint: "https://api.pioneer.ai/gliner-2",
    apiKey: "test-key",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          result: {
            entities: {
              platform: ["iPhone 15"],
              location: [],
              steps: ["update", "Pay"],
              expected: ["Pay"],
              actual: ["checkout crashes"],
              is_bug_report: []
            }
          },
          token_usage: 15
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" }
        }
      )
  });

  assert.deepEqual(result.entities, [
    { name: "platform", value: "iPhone 15" },
    { name: "steps", value: "update" },
    { name: "steps", value: "Pay" },
    { name: "expected", value: "Pay" },
    { name: "actual", value: "checkout crashes" }
  ]);
  assert.deepEqual(result.normalized, {
    platform: "iPhone 15",
    steps: "update",
    expected: "Pay",
    actual: "checkout crashes"
  });
});

test("extractWithFastino falls back to parser when Fastino request fails", async () => {
  const result = await extractWithFastino(
    [
      "platform: Web",
      "location: checkout",
      "steps: click pay",
      "expected: confirmation shown",
      "actual: button does nothing"
    ].join("\n"),
    {
      endpoint: "https://api.pioneer.ai/inference",
      apiKey: "test-key",
      modelId: "model_123",
      fetchImpl: async () => {
        throw new Error("network down");
      }
    }
  );

  assert.equal(result.normalized.platform, "Web");
  assert.equal(result.normalized.actual, "button does nothing");
  assert.deepEqual(result.entities, [
    { name: "platform", value: "Web" },
    { name: "location", value: "checkout" },
    { name: "steps", value: "click pay" },
    { name: "expected", value: "confirmation shown" },
    { name: "actual", value: "button does nothing" }
  ]);
});
