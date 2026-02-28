export type CompletenessField = "platform" | "location" | "steps" | "expected" | "actual";

export type ExtractedEntity = {
  name: string;
  value: string;
};

export type NormalizedFeedback = {
  platform?: string;
  location?: string;
  steps?: string;
  expected?: string;
  actual?: string;
};

const normalizedFieldNames = ["platform", "location", "steps", "expected", "actual"] as const;

type FastinoExtractionOptions = {
  endpoint?: string;
  apiKey?: string;
  modelId?: string;
  fetchImpl?: typeof fetch;
  onError?: (error: unknown) => void;
};

export function computeCompleteness(normalized: NormalizedFeedback): {
  score: number;
  missing: CompletenessField[];
} {
  const fields: CompletenessField[] = [...normalizedFieldNames];
  const missing = fields.filter((field) => !hasValue(normalized[field]));
  return {
    score: fields.length - missing.length,
    missing
  };
}

export async function extractWithFastino(
  text: string,
  options: FastinoExtractionOptions = {}
): Promise<{
  entities: ExtractedEntity[];
  normalized: NormalizedFeedback;
}> {
  const fallbackNormalized = normalizeFeedbackText(text);
  const fallbackResult = {
    entities: normalizedToEntities(fallbackNormalized),
    normalized: fallbackNormalized
  };
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const apiKey = (options.apiKey ?? process.env.FASTINO_API_KEY ?? "").trim();
  const modelId = (options.modelId ?? process.env.FASTINO_MODEL_ID ?? process.env.PIONEER_MODEL_ID ?? "").trim();
  const endpoint = (
    options.endpoint ??
    process.env.FASTINO_API_URL ??
    process.env.FASTINO_URL ??
    "https://api.pioneer.ai/inference"
  ).trim();

  const requiresModelId = endpoint.toLowerCase().includes("/inference");

  if (!fetchImpl || !apiKey || !endpoint || (requiresModelId && !modelId)) {
    return fallbackResult;
  }

  try {
    const requestBody: Record<string, unknown> = {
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

    const payload = (await response.json()) as unknown;
    const fastinoNormalized = readFastinoNormalized(payload);
    const mergedNormalized = mergeNormalized(fastinoNormalized, fallbackNormalized);
    const parsedEntities = readFastinoEntities(payload);

    return {
      entities: parsedEntities.length > 0 ? parsedEntities : normalizedToEntities(mergedNormalized),
      normalized: mergedNormalized
    };
  } catch (error) {
    options.onError?.(error);
    return fallbackResult;
  }
}

export function normalizeFeedbackText(text: string): NormalizedFeedback {
  const normalized: NormalizedFeedback = {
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

function readFastinoNormalized(payload: unknown): NormalizedFeedback {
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

function readFastinoEntities(payload: unknown): ExtractedEntity[] {
  const objects = collectCandidateObjects(payload);
  const entities: ExtractedEntity[] = [];
  const seen = new Set<string>();

  const pushEntity = (name: string, value: string): void => {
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

function extractField(text: string, keys: string[]): string | undefined {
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

function collectCandidateObjects(payload: unknown): Record<string, unknown>[] {
  if (!isRecord(payload)) {
    return [];
  }

  const objects: Record<string, unknown>[] = [payload];
  const queue: unknown[] = [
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

function readFieldValue(record: Record<string, unknown>, keys: string[]): string | undefined {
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

function readFirstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = toText(record[key]);
    if (value) {
      return value;
    }
  }

  return undefined;
}

function mergeNormalized(primary: NormalizedFeedback, fallback: NormalizedFeedback): NormalizedFeedback {
  const merged: NormalizedFeedback = {};

  for (const fieldName of normalizedFieldNames) {
    const chosen = hasValue(primary[fieldName]) ? primary[fieldName] : fallback[fieldName];
    if (hasValue(chosen)) {
      merged[fieldName] = chosen;
    }
  }

  return merged;
}

function normalizedToEntities(normalized: NormalizedFeedback): ExtractedEntity[] {
  const entities: ExtractedEntity[] = [];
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

function normalizedFromEntities(entities: ExtractedEntity[]): NormalizedFeedback {
  const normalized: NormalizedFeedback = {};

  const aliases: Record<string, keyof NormalizedFeedback> = {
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

function hasAnyNormalizedValue(normalized: NormalizedFeedback): boolean {
  for (const fieldName of normalizedFieldNames) {
    if (hasValue(normalized[fieldName])) {
      return true;
    }
  }

  return false;
}

function toText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasValue(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
