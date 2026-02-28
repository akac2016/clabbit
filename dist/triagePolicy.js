"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decideNextAction = decideNextAction;
exports.decideTriagePolicy = decideTriagePolicy;
function hasAdequateLocation(location) {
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
function hasValidHttpUrl(value) {
    if (typeof value !== "string" || value.trim().length === 0) {
        return false;
    }
    try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    }
    catch {
        return false;
    }
}
function hasAdequateVerificationTarget(extraction) {
    return hasValidHttpUrl(extraction.url) || hasAdequateLocation(extraction.location);
}
function decideNextAction(extraction, completeness) {
    if (extraction.is_bug_report && completeness.score >= 3) {
        return "DRAFT_ISSUE";
    }
    if (hasAdequateVerificationTarget(extraction)) {
        return "VERIFY";
    }
    return "REQUEST_DETAILS";
}
function decideTriagePolicy(extraction, completeness) {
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
