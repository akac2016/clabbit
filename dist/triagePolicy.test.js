"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const completeness_1 = require("./completeness");
const triagePolicy_1 = require("./triagePolicy");
function isLikelyBugReport(text) {
    const lower = text.toLowerCase();
    return ["bug", "error", "fail", "broken", "crash", "exception", "issue"].some((signal) => lower.includes(signal));
}
function extractFirstHttpUrl(text) {
    const match = text.match(/https?:\/\/[^\s<>"')\]]+/i);
    if (!match) {
        return undefined;
    }
    return match[0];
}
const fixtures = [
    {
        id: "missing-details-requests-info",
        message: "bug: crashes after login",
        expectedAction: "REQUEST_DETAILS"
    },
    {
        id: "complete-non-bug-verifies",
        message: [
            "platform: web",
            "location: settings page",
            "steps: open settings and click save",
            "expected: preferences are saved",
            "actual: success toast is shown"
        ].join("\n"),
        expectedAction: "VERIFY"
    },
    {
        id: "url-context-verifies-even-with-partial-structured-fields",
        message: "Actual: profile never loads at https://app.example.com/profile",
        expectedAction: "VERIFY"
    },
    {
        id: "non-bug-without-url-or-location-requests-info",
        message: [
            "platform: web",
            "steps: click save",
            "expected: preferences save",
            "actual: success toast appears"
        ].join("\n"),
        expectedAction: "REQUEST_DETAILS"
    },
    {
        id: "complete-bug-drafts-issue",
        message: [
            "platform: ios",
            "location: checkout screen",
            "steps: tap pay now",
            "expected: payment sheet opens",
            "actual: app crash occurs"
        ].join("\n"),
        expectedAction: "DRAFT_ISSUE"
    }
];
for (const fixture of fixtures) {
    (0, node_test_1.default)(`T3 fixture: ${fixture.id}`, () => {
        const extraction = (0, completeness_1.normalizeFeedbackText)(fixture.message);
        const completeness = (0, completeness_1.computeCompleteness)(extraction);
        const action = (0, triagePolicy_1.decideNextAction)({
            ...extraction,
            is_bug_report: isLikelyBugReport(fixture.message),
            url: extractFirstHttpUrl(fixture.message)
        }, completeness);
        strict_1.default.equal(action, fixture.expectedAction);
    });
}
