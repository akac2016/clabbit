import { TriageActionTaken, TriageOutcomeStatus } from "./triageLog";
import { NormalizedFeedback, computeCompleteness } from "./completeness";

export type Extraction = NormalizedFeedback & {
  is_bug_report: boolean;
  url?: string;
};

function hasAdequateLocation(location: string | undefined): boolean {
  if (typeof location !== "string") {
    return false;
  }

  const normalized = location.trim().toLowerCase();
  if (normalized.length < 3) {
    return false;
  }

  if (["unknown", "n/a", "na", "none", "tbd"].includes(normalized)) {
    return false;
  }

  return true;
}

function hasValidHttpUrl(value: string | undefined): boolean {
  if (typeof value !== "string" || value.trim().length === 0) {
    return false;
  }

  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function hasAdequateVerificationTarget(extraction: Extraction): boolean {
  return hasValidHttpUrl(extraction.url) || hasAdequateLocation(extraction.location);
}

export function decideNextAction(
  extraction: Extraction,
  completeness: ReturnType<typeof computeCompleteness>
): TriageActionTaken {
  if (extraction.is_bug_report && completeness.score >= 3) {
    return "DRAFT_ISSUE";
  }

  if (hasAdequateVerificationTarget(extraction)) {
    return "VERIFY";
  }

  return "REQUEST_DETAILS";
}

export function decideTriagePolicy(
  extraction: Extraction,
  completeness: ReturnType<typeof computeCompleteness>
): {
  action_taken: TriageActionTaken;
  outcome_status: TriageOutcomeStatus;
} {
  const actionTaken = decideNextAction(extraction, completeness);

  switch (actionTaken) {
    case "DRAFT_ISSUE":
      return {
        action_taken: "DRAFT_ISSUE",
        outcome_status: "drafted"
      };
    case "VERIFY":
      return {
        action_taken: "VERIFY",
        outcome_status: "verified"
      };
    default:
      return {
        action_taken: "REQUEST_DETAILS",
        outcome_status: "needs_info"
      };
  }
}
