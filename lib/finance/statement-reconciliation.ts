type StatementLine = { _id: string; amount: number }
type StatementMatch = { lineId: string; amount: number; undone?: number }

// A matching total alone is insufficient: two pending lines can cancel out.
export function reconciliationSummary(
  lines: StatementLine[],
  imports: StatementMatch[],
  total: number,
  truncated: boolean,
) {
  const byId = new Map(lines.map((line) => [line._id, line.amount]))
  const linked = new Set<string>()
  let matched = 0
  let inconsistent =
    byId.size !== lines.length || lines.reduce((sum, line) => sum + line.amount, 0) !== total
  for (const row of imports) {
    if (row.undone !== undefined) continue
    if (linked.has(row.lineId) || byId.get(row.lineId) !== row.amount) {
      inconsistent = true
      continue
    }
    linked.add(row.lineId)
    matched += row.amount
  }
  const pending = lines.length - linked.size
  return {
    linked,
    pending,
    matched,
    difference: total - matched,
    inconsistent,
    complete: lines.length > 0 && !pending && !truncated && !inconsistent,
  }
}
