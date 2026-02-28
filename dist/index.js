"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_http_1 = __importDefault(require("node:http"));
const dotenv_1 = __importDefault(require("dotenv"));
const bolt_1 = require("@slack/bolt");
const completeness_1 = require("./completeness");
const triageLog_1 = require("./triageLog");
const triagePolicy_1 = require("./triagePolicy");
const verification_1 = require("./verification");
dotenv_1.default.config();
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const slackPort = Number(process.env.SLACK_PORT ?? 3001);
const userFeedbackChannelId = process.env.SLACK_USER_FEEDBACK_CHANNEL_ID ?? "";
const githubRepo = process.env.GITHUB_REPOSITORY ?? "";
const githubToken = process.env.GITHUB_TOKEN ?? "";
const addDetailsActionId = "open_add_details_modal";
const addDetailsModalCallbackId = "add_details_modal";
const inputBlockIds = {
    platform: "details_platform",
    location: "details_location",
    steps: "details_steps",
    expected: "details_expected",
    actual: "details_actual",
    linkOrScreenshot: "details_link_or_screenshot"
};
const inputActionIds = {
    platform: "platform_input",
    location: "location_input",
    steps: "steps_input",
    expected: "expected_input",
    actual: "actual_input",
    linkOrScreenshot: "link_or_screenshot_input"
};
const triageStateByReply = new Map();
function stateKey(channel, ts) {
    return `${channel}:${ts}`;
}
function toOptionalText(value) {
    if (typeof value !== "string") {
        return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}
function truncateValue(value, max = 500) {
    if (value.length <= max) {
        return value;
    }
    return `${value.slice(0, max - 1)}…`;
}
function displayOrTbd(value) {
    if (!value) {
        return "_TBD_";
    }
    return truncateValue(value);
}
function buildTriageSummary(normalized, linkOrScreenshot) {
    return [
        "*Thanks for the feedback. Triage started.*",
        `1. Platform: ${displayOrTbd(normalized.platform)}`,
        `2. Location: ${displayOrTbd(normalized.location)}`,
        `3. Steps: ${displayOrTbd(normalized.steps)}`,
        `4. Expected: ${displayOrTbd(normalized.expected)}`,
        `5. Actual: ${displayOrTbd(normalized.actual)}`,
        `6. Link/Screenshot: ${displayOrTbd(linkOrScreenshot)}`
    ].join("\n");
}
function buildTriageReplyText(normalized, completeness, linkOrScreenshot) {
    const completenessLine = `*Completeness ${completeness.score}/5*`;
    const missingLine = completeness.missing.length > 0
        ? `Missing: ${completeness.missing.join(", ")}`
        : "Missing: none";
    return [completenessLine, missingLine, "", buildTriageSummary(normalized, linkOrScreenshot)].join("\n");
}
function serializeButtonContext(context) {
    return JSON.stringify(context);
}
function parseButtonContext(rawValue) {
    try {
        const parsed = JSON.parse(rawValue);
        if (typeof parsed.channel !== "string" ||
            typeof parsed.threadTs !== "string" ||
            typeof parsed.messageId !== "string") {
            return null;
        }
        return {
            channel: parsed.channel,
            threadTs: parsed.threadTs,
            messageId: parsed.messageId
        };
    }
    catch {
        return null;
    }
}
function parseModalContext(rawValue) {
    try {
        const parsed = JSON.parse(rawValue);
        if (typeof parsed.channel !== "string" ||
            typeof parsed.threadTs !== "string" ||
            typeof parsed.messageId !== "string" ||
            typeof parsed.triageTs !== "string") {
            return null;
        }
        return {
            channel: parsed.channel,
            threadTs: parsed.threadTs,
            messageId: parsed.messageId,
            triageTs: parsed.triageTs
        };
    }
    catch {
        return null;
    }
}
function buildTriageReplyBlocks(context, normalized, completeness, linkOrScreenshot) {
    return [
        {
            type: "section",
            text: {
                type: "mrkdwn",
                text: buildTriageReplyText(normalized, completeness, linkOrScreenshot)
            }
        },
        {
            type: "actions",
            elements: [
                {
                    type: "button",
                    action_id: addDetailsActionId,
                    style: "primary",
                    text: {
                        type: "plain_text",
                        text: "Add details",
                        emoji: true
                    },
                    value: serializeButtonContext(context)
                }
            ]
        }
    ];
}
function inputBlock(blockId, actionId, label, multiline = false, initialValue) {
    const element = {
        type: "plain_text_input",
        action_id: actionId,
        multiline
    };
    if (initialValue) {
        element.initial_value = initialValue;
    }
    return {
        type: "input",
        block_id: blockId,
        label: {
            type: "plain_text",
            text: label
        },
        optional: true,
        element
    };
}
function buildAddDetailsModal(context, state) {
    return {
        type: "modal",
        callback_id: addDetailsModalCallbackId,
        private_metadata: JSON.stringify(context),
        title: {
            type: "plain_text",
            text: "Add details"
        },
        submit: {
            type: "plain_text",
            text: "Save"
        },
        close: {
            type: "plain_text",
            text: "Cancel"
        },
        blocks: [
            inputBlock(inputBlockIds.platform, inputActionIds.platform, "Platform", false, state?.normalized.platform),
            inputBlock(inputBlockIds.location, inputActionIds.location, "Location", false, state?.normalized.location),
            inputBlock(inputBlockIds.steps, inputActionIds.steps, "Steps", true, state?.normalized.steps),
            inputBlock(inputBlockIds.expected, inputActionIds.expected, "Expected result", true, state?.normalized.expected),
            inputBlock(inputBlockIds.actual, inputActionIds.actual, "Actual result", true, state?.normalized.actual),
            inputBlock(inputBlockIds.linkOrScreenshot, inputActionIds.linkOrScreenshot, "Link or screenshot (optional)", false, state?.linkOrScreenshot)
        ]
    };
}
function readModalInputValue(stateValues, blockId, actionId) {
    const block = stateValues[blockId];
    if (!block) {
        return undefined;
    }
    const action = block[actionId];
    if (!action) {
        return undefined;
    }
    return toOptionalText(action.value);
}
function readModalDetails(stateValues) {
    return {
        platform: readModalInputValue(stateValues, inputBlockIds.platform, inputActionIds.platform),
        location: readModalInputValue(stateValues, inputBlockIds.location, inputActionIds.location),
        steps: readModalInputValue(stateValues, inputBlockIds.steps, inputActionIds.steps),
        expected: readModalInputValue(stateValues, inputBlockIds.expected, inputActionIds.expected),
        actual: readModalInputValue(stateValues, inputBlockIds.actual, inputActionIds.actual),
        linkOrScreenshot: readModalInputValue(stateValues, inputBlockIds.linkOrScreenshot, inputActionIds.linkOrScreenshot)
    };
}
function isLikelyBugReport(text) {
    const lower = text.toLowerCase();
    const bugSignals = [
        "bug",
        "error",
        "fail",
        "failing",
        "broken",
        "crash",
        "exception",
        "stack trace",
        "not working",
        "issue"
    ];
    return bugSignals.some((signal) => lower.includes(signal));
}
function isBugReportEntityValue(value) {
    const normalized = value.trim().toLowerCase();
    if (!normalized) {
        return undefined;
    }
    if (["true", "1", "yes", "bug", "bug_report"].includes(normalized)) {
        return true;
    }
    if (["false", "0", "no", "non_bug", "not_bug"].includes(normalized)) {
        return false;
    }
    return undefined;
}
function inferBugReportFromEntities(entities) {
    for (const entity of entities) {
        const key = entity.name.trim().toLowerCase();
        if (!["is_bug_report", "bug_report", "bug"].includes(key)) {
            continue;
        }
        const parsedValue = isBugReportEntityValue(entity.value);
        if (typeof parsedValue === "boolean") {
            return parsedValue;
        }
    }
    return undefined;
}
function extractFirstHttpUrl(text) {
    if (!text) {
        return undefined;
    }
    const match = text.match(/https?:\/\/[^\s<>"')\]]+/i);
    if (!match) {
        return undefined;
    }
    const cleaned = match[0].replace(/[.,!?;:]+$/, "");
    try {
        const parsed = new URL(cleaned);
        if (!["http:", "https:"].includes(parsed.protocol)) {
            return undefined;
        }
        return parsed.toString();
    }
    catch {
        return undefined;
    }
}
function buildVerificationHints(normalized) {
    const hints = [
        normalized.platform ? `platform=${truncateValue(normalized.platform, 120)}` : undefined,
        normalized.location ? `location=${truncateValue(normalized.location, 120)}` : undefined,
        normalized.steps ? `steps=${truncateValue(normalized.steps, 120)}` : undefined,
        normalized.expected ? `expected=${truncateValue(normalized.expected, 120)}` : undefined,
        normalized.actual ? `actual=${truncateValue(normalized.actual, 120)}` : undefined
    ];
    return hints.filter((value) => typeof value === "string");
}
function buildVerificationFindingsText(summary, evidenceLinks) {
    const evidenceSection = evidenceLinks.length > 0 ? evidenceLinks.map((link, index) => `${index + 1}. ${link}`).join("\n") : "_None_";
    return ["*Verification findings*", `Summary: ${summary}`, "", "*Evidence links*", evidenceSection].join("\n");
}
function toIssueField(value, fallback = "_TBD_") {
    if (!value) {
        return fallback;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : fallback;
}
function buildIssueSteps(steps) {
    if (!steps) {
        return ["1. _TBD_", "2. _TBD_", "3. _TBD_"];
    }
    const parts = steps
        .split("\n")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
    if (parts.length === 0) {
        return ["1. _TBD_", "2. _TBD_", "3. _TBD_"];
    }
    return parts.map((part, index) => `${index + 1}. ${part}`);
}
function pickIssueSummary(messageText, normalized) {
    const firstLine = messageText
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? "";
    const looksLikeFieldLine = /^(platform|location|steps|expected|actual)\s*[:\-]/i.test(firstLine);
    if (firstLine && !looksLikeFieldLine) {
        return firstLine;
    }
    if (normalized.actual) {
        return normalized.actual;
    }
    if (normalized.steps) {
        return normalized.steps;
    }
    return "Bug report from Slack feedback channel";
}
function makeIssueDraft(messageText, normalized, classificationSource) {
    const summary = pickIssueSummary(messageText, normalized);
    const steps = buildIssueSteps(normalized.steps);
    const classificationSourceText = classificationSource === "fastino_entity" ? "Fastino entity extraction." : "keyword detection.";
    return [
        "# Summary",
        summary,
        "",
        "# Environment",
        "- App version: _Unknown_",
        `- Platform: ${toIssueField(normalized.platform, "_Unknown_")}`,
        `- Location: ${toIssueField(normalized.location, "_Unknown_")}`,
        "- Reporter context: Slack feedback channel",
        "",
        "# Steps",
        ...steps,
        "",
        "# Expected vs Actual",
        `- Expected: ${toIssueField(normalized.expected)}`,
        `- Actual: ${toIssueField(normalized.actual)}`,
        "",
        "# Evidence",
        "- Original report:",
        "```text",
        messageText.trim() || "(empty message)",
        "```",
        "",
        "# Agent findings",
        `- Classified as bug-type message via ${classificationSourceText}`,
        "- Generated draft issue artifact for human refinement.",
        "",
        "# Questions",
        "- Can the reporter provide exact reproduction steps?",
        "- Is this a regression? If yes, what changed and when?",
        "- What is the user-visible impact and severity?"
    ].join("\n");
}
async function createGithubIssueFromDraft(body, fallbackTitle) {
    if (!githubRepo || !githubToken) {
        return null;
    }
    const issueTitle = fallbackTitle.slice(0, 120) || "Bug report from Slack feedback";
    const response = await fetch(`https://api.github.com/repos/${githubRepo}/issues`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${githubToken}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            title: issueTitle,
            body
        })
    });
    if (!response.ok) {
        return null;
    }
    const data = (await response.json());
    return data.html_url ?? null;
}
const app = new bolt_1.App({
    token: process.env.SLACK_BOT_TOKEN ?? "",
    signingSecret: process.env.SLACK_SIGNING_SECRET ?? "",
    socketMode: process.env.SLACK_SOCKET_MODE === "true",
    appToken: process.env.SLACK_APP_TOKEN,
    logLevel: bolt_1.LogLevel.INFO
});
app.action(addDetailsActionId, async ({ ack, body, client, logger }) => {
    await ack();
    if (!("trigger_id" in body) || typeof body.trigger_id !== "string") {
        return;
    }
    if (!("container" in body) || typeof body.container !== "object" || body.container === null) {
        return;
    }
    const triageTs = "message_ts" in body.container && typeof body.container.message_ts === "string"
        ? body.container.message_ts
        : "";
    if (!triageTs) {
        return;
    }
    let buttonValue = "";
    if ("actions" in body && Array.isArray(body.actions) && body.actions.length > 0) {
        const firstAction = body.actions[0];
        if ("value" in firstAction && typeof firstAction.value === "string") {
            buttonValue = firstAction.value;
        }
    }
    const buttonContext = parseButtonContext(buttonValue);
    if (!buttonContext) {
        logger.warn("Failed to parse Add details button context.");
        return;
    }
    const modalContext = {
        ...buttonContext,
        triageTs
    };
    const currentState = triageStateByReply.get(stateKey(modalContext.channel, modalContext.triageTs));
    await client.views.open({
        trigger_id: body.trigger_id,
        view: buildAddDetailsModal(modalContext, currentState)
    });
});
app.view(addDetailsModalCallbackId, async ({ ack, client, logger, view }) => {
    await ack();
    const modalContext = parseModalContext(view.private_metadata);
    if (!modalContext) {
        logger.warn("Failed to parse Add details modal metadata.");
        return;
    }
    const key = stateKey(modalContext.channel, modalContext.triageTs);
    const existingState = triageStateByReply.get(key);
    const details = readModalDetails(view.state.values);
    const mergedNormalized = {
        platform: details.platform ?? existingState?.normalized.platform,
        location: details.location ?? existingState?.normalized.location,
        steps: details.steps ?? existingState?.normalized.steps,
        expected: details.expected ?? existingState?.normalized.expected,
        actual: details.actual ?? existingState?.normalized.actual
    };
    const linkOrScreenshot = details.linkOrScreenshot ?? existingState?.linkOrScreenshot;
    const completeness = (0, completeness_1.computeCompleteness)(mergedNormalized);
    const messageContext = {
        channel: modalContext.channel,
        threadTs: modalContext.threadTs,
        messageId: modalContext.messageId
    };
    const replyText = buildTriageReplyText(mergedNormalized, completeness, linkOrScreenshot);
    await client.chat.update({
        channel: modalContext.channel,
        ts: modalContext.triageTs,
        text: replyText,
        blocks: buildTriageReplyBlocks(messageContext, mergedNormalized, completeness, linkOrScreenshot)
    });
    triageStateByReply.set(key, {
        messageId: modalContext.messageId,
        normalized: mergedNormalized,
        linkOrScreenshot
    });
});
app.message(async ({ message, client, logger }) => {
    if (!userFeedbackChannelId) {
        logger.warn("SLACK_USER_FEEDBACK_CHANNEL_ID is not set; skipping message handling.");
        return;
    }
    if (message.channel !== userFeedbackChannelId) {
        return;
    }
    const isBotMessage = ("subtype" in message && message.subtype === "bot_message") ||
        ("bot_id" in message && Boolean(message.bot_id));
    const hasUser = "user" in message && Boolean(message.user);
    if (isBotMessage || !hasUser) {
        return;
    }
    if ("thread_ts" in message && Boolean(message.thread_ts)) {
        return;
    }
    const rawText = "text" in message && typeof message.text === "string" ? message.text : "";
    const extraction = await (0, completeness_1.extractWithFastino)(rawText, {
        onError: (error) => {
            logger.warn(`Fastino extraction failed; falling back to parser: ${String(error)}`);
        }
    });
    const normalized = extraction.normalized;
    const completeness = (0, completeness_1.computeCompleteness)(normalized);
    const isBugReportFromFastino = inferBugReportFromEntities(extraction.entities);
    const verificationUrl = extractFirstHttpUrl(rawText) ?? extractFirstHttpUrl(normalized.location);
    const policy = (0, triagePolicy_1.decideTriagePolicy)({
        ...normalized,
        is_bug_report: typeof isBugReportFromFastino === "boolean"
            ? isBugReportFromFastino
            : isLikelyBugReport(rawText),
        url: verificationUrl
    }, completeness);
    const messageId = ("client_msg_id" in message && typeof message.client_msg_id === "string" && message.client_msg_id) ||
        ("ts" in message && typeof message.ts === "string" && message.ts) ||
        "";
    if (policy.action_taken === "DRAFT_ISSUE") {
        const draft = makeIssueDraft(rawText, normalized, typeof isBugReportFromFastino === "boolean" ? "fastino_entity" : "keyword");
        const githubIssueUrl = await createGithubIssueFromDraft(draft, rawText.split("\n")[0]?.trim() || "Bug report from Slack feedback");
        const destinationNote = githubIssueUrl
            ? `Posted to GitHub: ${githubIssueUrl}`
            : "Posted as draft artifact in this Slack thread.";
        await client.chat.postMessage({
            channel: message.channel,
            thread_ts: message.ts,
            text: ["*Issue draft artifact*", "```markdown", draft, "```", destinationNote].join("\n")
        });
        try {
            await (0, triageLog_1.logTriageRun)({
                message_id: messageId,
                timestamp: new Date().toISOString(),
                raw_text: rawText,
                extracted_fields: normalized,
                action_taken: policy.action_taken,
                outcome_status: policy.outcome_status
            });
        }
        catch (error) {
            logger.warn(`Failed to write triage log: ${String(error)}`);
        }
        return;
    }
    if (policy.action_taken === "VERIFY") {
        const verificationResult = verificationUrl
            ? await (0, verification_1.verifyWithYutori)({
                url: verificationUrl,
                hints: buildVerificationHints(normalized),
                onError: (error) => {
                    logger.warn(`Yutori verification failed; falling back to local evidence: ${String(error)}`);
                }
            })
            : {
                evidenceLinks: [],
                summary: `Verification selected from location context (${displayOrTbd(normalized.location)}), but no URL was provided.`
            };
        await client.chat.postMessage({
            channel: message.channel,
            thread_ts: message.ts,
            text: buildVerificationFindingsText(verificationResult.summary, verificationResult.evidenceLinks)
        });
    }
    const buttonContext = {
        channel: message.channel,
        threadTs: message.ts,
        messageId
    };
    const triageText = buildTriageReplyText(normalized, completeness);
    const triageReply = await client.chat.postMessage({
        channel: message.channel,
        thread_ts: message.ts,
        text: triageText,
        blocks: buildTriageReplyBlocks(buttonContext, normalized, completeness)
    });
    if (typeof triageReply.ts === "string" && triageReply.ts.length > 0) {
        triageStateByReply.set(stateKey(message.channel, triageReply.ts), {
            messageId,
            normalized
        });
    }
    try {
        await (0, triageLog_1.logTriageRun)({
            message_id: messageId,
            timestamp: new Date().toISOString(),
            raw_text: rawText,
            extracted_fields: normalized,
            action_taken: policy.action_taken,
            outcome_status: policy.outcome_status
        });
    }
    catch (error) {
        logger.warn(`Failed to write triage log: ${String(error)}`);
    }
});
const server = node_http_1.default.createServer((req, res) => {
    if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
});
server.listen(port, host, () => {
    // Avoid startup failure when secrets are not set during scaffold.
    if (process.env.SLACK_BOT_TOKEN && process.env.SLACK_SIGNING_SECRET) {
        void app.start(slackPort);
    }
    process.stdout.write(`HTTP server listening on ${host}:${port}\n`);
});
