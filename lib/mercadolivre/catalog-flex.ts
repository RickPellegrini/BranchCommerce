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
