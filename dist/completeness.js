"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeCompleteness = computeCompleteness;
exports.extractWithFastino = extractWithFastino;
exports.normalizeFeedbackText = normalizeFeedbackText;
const normalizedFieldNames = ["platform", "location", "steps", "expected", "actual"];
function computeCompleteness(normalized) {
    const fields = [...normalizedFieldNames];
    const missing = fields.filter((field) => !hasValue(normalized[field]));
    return {
        score: fields.length - missing.length,
        missing
    };
}
async function extractWithFastino(text, options = {}) {
    const fallbackNormalized = normalizeFeedbackText(text);
    const fallbackResult = {
        entities: normalizedToEntities(fallbackNormalized),
        normalized: fallbackNormalized
    };
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const apiKey = (options.apiKey ?? process.env.FASTINO_API_KEY ?? "").trim();
    const modelId = (options.modelId ?? process.env.FASTINO_MODEL_ID ?? process.env.PIONEER_MODEL_ID ?? "").trim();
    const endpoint = (options.endpoint ??
        process.env.FASTINO_API_URL ??
        process.env.FASTINO_URL ??
        "https://api.pioneer.ai/inference").trim();
    const requiresModelId = endpoint.toLowerCase().includes("/inference");
    if (!fetchImpl || !apiKey || !endpoint || (requiresModelId && !modelId)) {
        return fallbackResult;
    }
    try {
        const requestBody = {
            task: "extract_entities",
            text,
            schema: [...normalizedFieldNames, "is_bug_report"]
        };
        if (modelId) {
            requestBody.model_id = modelId;
        }
        const response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "X-API-Key": apiKey,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(requestBody)
        });
        if (!response.ok) {
            throw new Error(`Fastino request failed with status ${response.status}`);
        }
        const payload = (await response.json());
        const fastinoNormalized = readFastinoNormalized(payload);
        const mergedNormalized = mergeNormalized(fastinoNormalized, fallbackNormalized);
        const parsedEntities = readFastinoEntities(payload);
        return {
            entities: parsedEntities.length > 0 ? parsedEntities : normalizedToEntities(mergedNormalized),
            normalized: mergedNormalized
        };
    }
    catch (error) {
        options.onError?.(error);
        return fallbackResult;
    }
}
function normalizeFeedbackText(text) {
    const normalized = {
        platform: extractField(text, ["platform", "device", "os", "browser"]),
        location: extractField(text, ["location", "screen", "page", "area"]),
        steps: extractField(text, ["steps", "repro", "reproduce"]),
        expected: extractField(text, ["expected", "expect"]),
        actual: extractField(text, ["actual", "happened", "result"])
    };
    if (!normalized.actual && hasValue(text)) {
        normalized.actual = text.trim();
    }
    return normalized;
}
function readFastinoNormalized(payload) {
    const fromEntities = normalizedFromEntities(readFastinoEntities(payload));
    if (hasAnyNormalizedValue(fromEntities)) {
        return fromEntities;
    }
    const objects = collectCandidateObjects(payload);
    for (const objectCandidate of objects) {
        const normalized = {
            platform: readFieldValue(objectCandidate, ["platform", "device", "os", "browser"]),
            location: readFieldValue(objectCandidate, ["location", "screen", "page", "area"]),
            steps: readFieldValue(objectCandidate, ["steps", "repro", "reproduce"]),
            expected: readFieldValue(objectCandidate, ["expected", "expect"]),
            actual: readFieldValue(objectCandidate, ["actual", "happened", "result"])
        };
        if (hasAnyNormalizedValue(normalized)) {
            return normalized;
        }
    }
    return {};
}
function readFastinoEntities(payload) {
    const objects = collectCandidateObjects(payload);
    const entities = [];
    const seen = new Set();
    const pushEntity = (name, value) => {
        const cleanName = name.trim();
        const cleanValue = value.trim();
        if (!cleanName || !cleanValue) {
            return;
        }
        const key = `${cleanName.toLowerCase()}::${cleanValue}`;
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        entities.push({
            name: cleanName,
            value: cleanValue
        });
    };
    for (const objectCandidate of objects) {
        const rawEntities = objectCandidate.entities;
        if (Array.isArray(rawEntities)) {
            for (const rawEntity of rawEntities) {
                if (typeof rawEntity === "string") {
                    pushEntity(rawEntity, rawEntity);
                    continue;
                }
                if (!isRecord(rawEntity)) {
                    continue;
                }
                const name = readFirstString(rawEntity, ["name", "key", "field", "type", "label"]);
                const value = readFirstString(rawEntity, ["value", "text", "content"]);
                if (name && value) {
                    pushEntity(name, value);
                }
            }
        }
        if (isRecord(rawEntities) && !Array.isArray(rawEntities)) {
            for (const [name, rawValue] of Object.entries(rawEntities)) {
                if (Array.isArray(rawValue)) {
                    for (const item of rawValue) {
                        const value = toText(item);
                        if (value) {
                            pushEntity(name, value);
                        }
                    }
                    continue;
                }
                if (isRecord(rawValue)) {
                    const value = readFirstString(rawValue, ["value", "text", "content"]);
                    if (value) {
                        pushEntity(name, value);
                    }
                    continue;
                }
                const value = toText(rawValue);
                if (value) {
                    pushEntity(name, value);
                }
            }
        }
    }
    return entities;
}
function extractField(text, keys) {
    const lines = text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    for (const line of lines) {
        const lowerLine = line.toLowerCase();
        for (const key of keys) {
            if (lowerLine.startsWith(`${key}:`) || lowerLine.startsWith(`${key} -`)) {
                const value = line.slice(key.length + 1).trim().replace(/^[\-:]\s*/, "");
                if (value.length > 0) {
                    return value;
                }
            }
        }
    }
    return undefined;
}
function collectCandidateObjects(payload) {
    if (!isRecord(payload)) {
        return [];
    }
    const objects = [payload];
    const queue = [
        payload.normalized,
        payload.extraction,
        payload.result,
        payload.output,
        payload.data
    ];
    while (queue.length > 0) {
        const candidate = queue.shift();
        if (!isRecord(candidate)) {
            continue;
        }
        objects.push(candidate);
        queue.push(candidate.normalized, candidate.extraction, candidate.result, candidate.output, candidate.data);
    }
    return objects;
}
function readFieldValue(record, keys) {
    const direct = readFirstString(record, keys);
    if (direct) {
        return direct;
    }
    for (const key of keys) {
        const nested = record[key];
        if (!isRecord(nested)) {
            continue;
        }
        const nestedValue = readFirstString(nested, ["value", "text", "content"]);
        if (nestedValue) {
            return nestedValue;
        }
    }
    return undefined;
}
function readFirstString(record, keys) {
    for (const key of keys) {
        const value = toText(record[key]);
        if (value) {
            return value;
        }
    }
    return undefined;
}
function mergeNormalized(primary, fallback) {
    const merged = {};
    for (const fieldName of normalizedFieldNames) {
        const chosen = hasValue(primary[fieldName]) ? primary[fieldName] : fallback[fieldName];
        if (hasValue(chosen)) {
            merged[fieldName] = chosen;
        }
    }
    return merged;
}
function normalizedToEntities(normalized) {
    const entities = [];
    for (const fieldName of normalizedFieldNames) {
        const value = normalized[fieldName];
        if (hasValue(value)) {
            entities.push({
                name: fieldName,
                value: value.trim()
            });
        }
    }
    return entities;
}
function normalizedFromEntities(entities) {
    const normalized = {};
    const aliases = {
        platform: "platform",
        device: "platform",
        os: "platform",
        browser: "platform",
        location: "location",
        screen: "location",
        page: "location",
        area: "location",
        steps: "steps",
        step: "steps",
        repro: "steps",
        reproduce: "steps",
        expected: "expected",
        expect: "expected",
        actual: "actual",
        result: "actual",
        happened: "actual"
    };
    for (const entity of entities) {
        const key = entity.name.trim().toLowerCase();
        const field = aliases[key];
        if (!field || hasValue(normalized[field])) {
            continue;
        }
        const value = toText(entity.value);
        if (value) {
            normalized[field] = value;
        }
    }
    return normalized;
}
function hasAnyNormalizedValue(normalized) {
    for (const fieldName of normalizedFieldNames) {
        if (hasValue(normalized[fieldName])) {
            return true;
        }
    }
    return false;
}
function toText(value) {
    if (typeof value !== "string") {
        return undefined;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
function hasValue(value) {
    return typeof value === "string" && value.trim().length > 0;
}
