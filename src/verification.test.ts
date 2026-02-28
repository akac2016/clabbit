import test from "node:test";
import assert from "node:assert/strict";
import { verifyWithYutori } from "./verification";

test("verifyWithYutori falls back to provided URL when endpoint is not configured", async () => {
  const result = await verifyWithYutori({
    url: "https://app.example.com/settings",
    hints: ["location=settings", "actual=save button no-op"],
    endpoint: ""
  });

  assert.deepEqual(result.evidenceLinks, ["https://app.example.com/settings"]);
  assert.match(result.summary, /Automated verification unavailable/i);
});

test("verifyWithYutori returns evidence links and summary from Yutori response", async () => {
  const result = await verifyWithYutori({
    url: "https://app.example.com/profile",
    endpoint: "https://yutori.test/verify",
    apiKey: "test-key",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          summary: "Reproduced stale profile state after refresh.",
          evidenceLinks: [
            "https://app.example.com/profile",
            "https://status.example.com/incidents/42",
            { url: "https://docs.example.com/troubleshooting/profile-cache" }
          ]
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" }
        }
      )
  });

  assert.equal(result.summary, "Reproduced stale profile state after refresh.");
  assert.deepEqual(result.evidenceLinks, [
    "https://app.example.com/profile",
    "https://status.example.com/incidents/42",
    "https://docs.example.com/troubleshooting/profile-cache"
  ]);
});

test("verifyWithYutori falls back when Yutori request fails", async () => {
  const result = await verifyWithYutori({
    url: "https://app.example.com/login",
    endpoint: "https://yutori.test/verify",
    apiKey: "test-key",
    fetchImpl: async () => {
      throw new Error("network down");
    }
  });

  assert.deepEqual(result.evidenceLinks, ["https://app.example.com/login"]);
  assert.match(result.summary, /Automated verification unavailable/i);
});
