import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { NormalizedFeedback } from "./completeness";

export type TriageActionTaken = "REQUEST_DETAILS" | "DRAFT_ISSUE" | "VERIFY";
export type TriageOutcomeStatus = "needs_info" | "drafted" | "verified" | "approved";

export type TriageLogEntry = {
  message_id: string;
  timestamp: string;
  raw_text: string;
  extracted_fields: NormalizedFeedback;
  action_taken: TriageActionTaken;
  outcome_status: TriageOutcomeStatus;
};

const defaultLogPath = path.resolve(process.cwd(), "logs", "triage-runs.jsonl");

export async function logTriageRun(entry: TriageLogEntry): Promise<void> {
  await mkdir(path.dirname(defaultLogPath), { recursive: true });
  await appendFile(defaultLogPath, `${JSON.stringify(entry)}\n`, "utf8");
}
