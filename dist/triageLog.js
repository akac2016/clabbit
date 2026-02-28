"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.logTriageRun = logTriageRun;
const promises_1 = require("node:fs/promises");
const node_path_1 = __importDefault(require("node:path"));
const defaultLogPath = node_path_1.default.resolve(process.cwd(), "logs", "triage-runs.jsonl");
async function logTriageRun(entry) {
    await (0, promises_1.mkdir)(node_path_1.default.dirname(defaultLogPath), { recursive: true });
    await (0, promises_1.appendFile)(defaultLogPath, `${JSON.stringify(entry)}\n`, "utf8");
}
