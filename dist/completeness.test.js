"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const completeness_1 = require("./completeness");
(0, node_test_1.default)("returns 5/5 when all fields are present", () => {
    const result = (0, completeness_1.computeCompleteness)({
        platform: "iOS 18",
        location: "Checkout page",
        steps: "Open cart and tap Pay",
        expected: "Payment sheet opens",
        actual: "App freezes"
    });
    strict_1.default.equal(result.score, 5);
    strict_1.default.deepEqual(result.missing, []);
});
(0, node_test_1.default)("returns partial score and missing fields when some fields are absent", () => {
    const result = (0, completeness_1.computeCompleteness)({
        platform: "Web",
        steps: "Click submit",
        actual: "Nothing happens"
    });
    strict_1.default.equal(result.score, 3);
    strict_1.default.deepEqual(result.missing, ["location", "expected"]);
});
(0, node_test_1.default)("treats empty/whitespace fields as missing", () => {
    const result = (0, completeness_1.computeCompleteness)({
        platform: "  ",
        location: "",
        steps: "\n",
        expected: "Should save",
        actual: "Did not save"
    });
    strict_1.default.equal(result.score, 2);
    strict_1.default.deepEqual(result.missing, ["platform", "location", "steps"]);
});
(0, node_test_1.default)("extractWithFastino uses Pioneer inference entities when available", async () => {
    const result = await (0, completeness_1.extractWithFastino)("bug: crashes after login", {
        endpoint: "https://api.pioneer.ai/inference",
        apiKey: "test-key",
        modelId: "model_123",
        fetchImpl: async () => new Response(JSON.stringify({
            entities: [
                { label: "platform", text: "iOS" },
                { label: "location", text: "Login screen" },
                { label: "steps", text: "Open app and sign in" },
                { label: "expected", text: "User lands on home" },
                { label: "actual", text: "App crashes" },
                { label: "is_bug_report", text: "true" }
            ]
        }), {
            status: 200,
            headers: { "content-type": "application/json" }
        })
    });
    strict_1.default.equal(result.normalized.platform, "iOS");
    strict_1.default.equal(result.normalized.actual, "App crashes");
    strict_1.default.deepEqual(result.entities, [
        { name: "platform", value: "iOS" },
        { name: "location", value: "Login screen" },
        { name: "steps", value: "Open app and sign in" },
        { name: "expected", value: "User lands on home" },
        { name: "actual", value: "App crashes" },
        { name: "is_bug_report", value: "true" }
    ]);
});
(0, node_test_1.default)("extractWithFastino supports base model endpoint without modelId", async () => {
    let capturedBody = "";
    const result = await (0, completeness_1.extractWithFastino)("On iPhone 15, checkout crashes when I hit Pay.", {
        endpoint: "https://api.pioneer.ai/gliner-2",
        apiKey: "test-key",
        fetchImpl: async (_input, init) => {
            capturedBody = String(init?.body ?? "");
            return new Response(JSON.stringify({
                entities: [
                    { label: "platform", text: "iPhone 15" },
                    { label: "location", text: "checkout" },
                    { label: "actual", text: "crashes when I hit Pay" }
                ]
            }), {
                status: 200,
                headers: { "content-type": "application/json" }
            });
        }
    });
    strict_1.default.equal(result.normalized.platform, "iPhone 15");
    strict_1.default.equal(result.normalized.location, "checkout");
    strict_1.default.equal(result.normalized.actual, "crashes when I hit Pay");
    strict_1.default.equal(capturedBody.includes("\"model_id\""), false);
});
(0, node_test_1.default)("extractWithFastino parses Pioneer result.entities object arrays", async () => {
    const result = await (0, completeness_1.extractWithFastino)("On iPhone 15, checkout crashes when I hit Pay after update.", {
        endpoint: "https://api.pioneer.ai/gliner-2",
        apiKey: "test-key",
        fetchImpl: async () => new Response(JSON.stringify({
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
        }), {
            status: 200,
            headers: { "content-type": "application/json" }
        })
    });
    strict_1.default.deepEqual(result.entities, [
        { name: "platform", value: "iPhone 15" },
        { name: "steps", value: "update" },
        { name: "steps", value: "Pay" },
        { name: "expected", value: "Pay" },
        { name: "actual", value: "checkout crashes" }
    ]);
    strict_1.default.deepEqual(result.normalized, {
        platform: "iPhone 15",
        steps: "update",
        expected: "Pay",
        actual: "checkout crashes"
    });
});
(0, node_test_1.default)("extractWithFastino falls back to parser when Fastino request fails", async () => {
    const result = await (0, completeness_1.extractWithFastino)([
        "platform: Web",
        "location: checkout",
        "steps: click pay",
        "expected: confirmation shown",
        "actual: button does nothing"
    ].join("\n"), {
        endpoint: "https://api.pioneer.ai/inference",
        apiKey: "test-key",
        modelId: "model_123",
        fetchImpl: async () => {
            throw new Error("network down");
        }
    });
    strict_1.default.equal(result.normalized.platform, "Web");
    strict_1.default.equal(result.normalized.actual, "button does nothing");
    strict_1.default.deepEqual(result.entities, [
        { name: "platform", value: "Web" },
        { name: "location", value: "checkout" },
        { name: "steps", value: "click pay" },
        { name: "expected", value: "confirmation shown" },
        { name: "actual", value: "button does nothing" }
    ]);
});
