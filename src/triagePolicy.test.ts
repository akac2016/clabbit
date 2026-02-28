import test from "node:test";
import assert from "node:assert/strict";
import { computeCompleteness, normalizeFeedbackText } from "./completeness";
import { decideNextAction } from "./triagePolicy";

function isLikelyBugReport(text: string): boolean {
  const lower = text.toLowerCase();
  return ["bug", "error", "fail", "broken", "crash", "exception", "issue"].some((signal) =>
    lower.includes(signal)
  );
}

function extractFirstHttpUrl(text: string): string | undefined {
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
] as const;

for (const fixture of fixtures) {
  test(`T3 fixture: ${fixture.id}`, () => {
    const extraction = normalizeFeedbackText(fixture.message);
    const completeness = computeCompleteness(extraction);
    const action = decideNextAction(
      {
        ...extraction,
        is_bug_report: isLikelyBugReport(fixture.message),
        url: extractFirstHttpUrl(fixture.message)
      },
      completeness
    );

    assert.equal(action, fixture.expectedAction);
  });
}
