export type VerifyWithYutoriInput = {
  url: string;
  hints?: string[];
  endpoint?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  onError?: (error: unknown) => void;
};

export type VerifyWithYutoriOutput = {
  evidenceLinks: string[];
  summary: string;
};

export async function verifyWithYutori({
  url,
  hints = [],
  endpoint,
  apiKey,
  fetchImpl,
  onError
}: VerifyWithYutoriInput): Promise<VerifyWithYutoriOutput> {
  const normalizedUrl = normalizeHttpUrl(url);
  if (!normalizedUrl) {
    return {
      evidenceLinks: [],
      summary: "Automated verification skipped: no valid HTTP URL was provided."
    };
  }

  const cleanHints = normalizeHints(hints);
  const fallback = buildFallbackResult(normalizedUrl, cleanHints);
  const resolvedFetch = fetchImpl ?? globalThis.fetch;
  const resolvedEndpoint = (endpoint ?? process.env.YUTORI_API_URL ?? "").trim();
  const resolvedApiKey = (apiKey ?? process.env.YUTORI_API_KEY ?? "").trim();

  if (!resolvedFetch || !resolvedEndpoint) {
    return fallback;
  }

  try {
    const response = await resolvedFetch(resolvedEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(resolvedApiKey ? { Authorization: `Bearer ${resolvedApiKey}` } : {})
      },
      body: JSON.stringify({
        url: normalizedUrl,
        hints: cleanHints
      })
    });

    if (!response.ok) {
      throw new Error(`Yutori request failed with status ${response.status}`);
    }

    const payload = (await response.json()) as unknown;
    const summary = readSummary(payload) ?? fallback.summary;
    const evidenceLinks = collectEvidenceLinks(payload, normalizedUrl);

    return {
      evidenceLinks: evidenceLinks.length > 0 ? evidenceLinks : [normalizedUrl],
      summary
    };
  } catch (error) {
    onError?.(error);
    return fallback;
  }
}

function buildFallbackResult(url: string, hints: string[]): VerifyWithYutoriOutput {
  const hintSuffix =
    hints.length > 0 ? ` Context hints: ${hints.slice(0, 2).join(" | ")}.` : "";

  return {
    evidenceLinks: [url],
    summary: `Automated verification unavailable. Using provided report URL as initial evidence.${hintSuffix}`
  };
}

function collectEvidenceLinks(payload: unknown, fallbackUrl: string): string[] {
  const links = new Set<string>([fallbackUrl]);
  collectLinksFromUnknown(payload, links);
  return [...links];
}

function collectLinksFromUnknown(value: unknown, links: Set<string>): void {
  if (typeof value === "string") {
    const normalized = normalizeHttpUrl(value);
    if (normalized) {
      links.add(normalized);
    }

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectLinksFromUnknown(item, links);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  const direct = normalizeHttpUrl(toText(value.url) ?? toText(value.link) ?? toText(value.href));
  if (direct) {
    links.add(direct);
  }

  collectLinksFromUnknown(value.evidenceLinks, links);
  collectLinksFromUnknown(value.evidence_links, links);
  collectLinksFromUnknown(value.links, links);
  collectLinksFromUnknown(value.sources, links);
  collectLinksFromUnknown(value.references, links);
}

function readSummary(payload: unknown): string | undefined {
  if (!isRecord(payload)) {
    return undefined;
  }

  const direct = toText(payload.summary) ?? toText(payload.finding) ?? toText(payload.analysis);
  if (direct) {
    return direct;
  }

  const findings = payload.findings;
  if (Array.isArray(findings)) {
    for (const finding of findings) {
      const textFinding = toText(finding);
      if (textFinding) {
        return textFinding;
      }

      if (isRecord(finding)) {
        const nestedFinding = toText(finding.summary) ?? toText(finding.text);
        if (nestedFinding) {
          return nestedFinding;
        }
      }
    }
  }

  const nestedSummary =
    readSummary(payload.result) ??
    readSummary(payload.output) ??
    readSummary(payload.data) ??
    readSummary(payload.verification);
  return nestedSummary;
}

function normalizeHints(hints: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const hint of hints) {
    if (typeof hint !== "string") {
      continue;
    }

    const trimmed = hint.trim();
    if (!trimmed) {
      continue;
    }

    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(trimmed);
  }

  return result;
}

function normalizeHttpUrl(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  try {
    const parsed = new URL(value.trim());
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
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
