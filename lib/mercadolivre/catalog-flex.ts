export function failureCounts() {
  return { denied401: 0, denied403: 0, denied429: 0, failures: 0 }
}

export function countFailure(counts: ReturnType<typeof failureCounts>, status: unknown) {
  if (status === 401 || status === 403 || status === 429) {
    counts[`denied${status}`]++
  } else {
    counts.failures++
  }
}

// A 403 on the product list does not imply a 403 on its individual listings.
// Report only an aggregate. Never expose the body of a rejected entry, and
// never interpret it as a negative signal for a shipping service.
export function itemAccessStatus(
  entries: unknown,
  candidates: readonly string[],
): "denied" | "partial" | undefined {
  if (!Array.isArray(entries) || !entries.length || !candidates.length) return
  const seen = new Set<string>()
  let rejected = 0
  for (const entry of entries) {
    const codes = [entry?.code, entry?.status_code].filter((code) => code != null)
    if (!codes.length || !codes.every((code) => code === 403)) continue
    // Some envelopes omit the ID. These contribute to the aggregate only.
    if (entry.id != null) {
      if (!candidates.includes(entry.id) || seen.has(entry.id)) continue
      seen.add(entry.id)
    }
    rejected++
  }
  if (!rejected) return
  return rejected === candidates.length && rejected === entries.length ? "denied" : "partial"
}

// Keep diagnostics useful without forwarding exception text, item IDs or credentials.
export type CatalogSource =
  | "product"
  | "offers"
  | "first-page"
  | "bulk"
  | "competition"
  | "profiles"
export type CatalogIssue = {
  source: CatalogSource
  status: 401 | 403 | 429
  policy?: true
}

function policyDenial(body: unknown) {
  if (typeof body === "string") {
    if (body.length > 4096) return false
    try {
      body = JSON.parse(body)
    } catch {
      return false
    }
  }
  if (!body || typeof body !== "object") return false
  const record = body as Record<string, unknown>
  return (
    record.blocked_by === "PolicyAgent" ||
    record.code === "PA_UNAUTHORIZED_RESULT_FROM_POLICIES" ||
    record.error === "PA_UNAUTHORIZED_RESULT_FROM_POLICIES"
  )
}

export function recordCatalogIssue(
  issues: CatalogIssue[],
  source: CatalogSource,
  status: unknown,
  body?: unknown,
) {
  if (status !== 401 && status !== 403 && status !== 429) return
  let issue = issues.find((i) => i.source === source && i.status === status)
  if (!issue) {
    issue = { source, status }
    issues.push(issue)
  }
  if (status === 403 && policyDenial(body)) issue.policy = true
}
