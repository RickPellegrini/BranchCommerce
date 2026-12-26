// Flex belongs to the listing. It can coexist with the dispatch service.
// Never infer its activation from a seller, a delivery window or a failed GET.
;(() => {
  const mlb = (id) => typeof id === "string" && /^MLB[1-9]\d{0,17}$/.test(id)
  const stop = new Set(["denied", "auth", "rate_limited", "skipped"])
  const states = new Set([
    ...stop,
    "active",
    "inactive",
    "not_found",
    "timeout",
    "invalid",
    "unavailable",
  ])
  function eligible(row) {
    return (
      mlb(row.itemId) &&
      !row.ignoreMain &&
      !row.ignoreShipping &&
      !row.deliveryBlocked &&
      row.canBuy !== false &&
      row.variationId == null &&
      row.variation_id == null &&
      row.price > 0 &&
      Number.isFinite(row.price) &&
      !["me1", "custom", "turbo"].includes(row.logistics) &&
      row.flexActive == null &&
      !row.flexConflict &&
      !row.unclearMode
    )
  }
  function matches(row, check) {
    return (
      row.itemId === check.itemId &&
      row.price === check.price &&
      row.store === check.store &&
      (row.sellerId ?? null) === (check.sellerId ?? null) &&
      (row.officialStoreId ?? null) === (check.officialStoreId ?? null)
    )
  }

  function create() {
    let scope,
      retryAt = 0
    const recent = new Map()
    function clear() {
      recent.clear()
      retryAt = 0
      scope = null
    }
    async function scan({ organizationId, product, rows, request, signal, valid, apply, trace }) {
      if (!mlb(product) || !organizationId || signal.aborted || !valid()) return
      if (scope?.org !== organizationId || scope.product !== product) {
        clear()
        scope = { org: organizationId, product }
      }
      const current = scope
      const live = () => !signal.aborted && current === scope && valid()
      const candidates = new Map(),
        cached = []
      for (const row of rows.slice(0, 50)) {
        if (!eligible(row) || row.itemId === product) {
          recent.delete(row.itemId)
          continue
        }
        const old = recent.get(row.itemId)
        if (old && old.until > Date.now() && matches(row, old)) {
          cached.push(old)
          trace?.(row.itemId, "flex_reused")
        } else {
          recent.delete(row.itemId)
          candidates.set(row.itemId, row)
        }
      }
      if (cached.length && live()) apply(cached)
      if (!candidates.size || !live()) return
      if (Date.now() < retryAt) return trace?.(null, "flex_pause")
      const items = [...candidates.values()].sort(
        (a, b) => Number(a.logistics === "fulfillment") - Number(b.logistics === "fulfillment"),
      )
      let empty = 0
      for (let offset = 0; offset < items.length && live(); offset += 6) {
        const batch = items.slice(offset, offset + 6)
        const ids = new Set(batch.map((r) => r.itemId))
        for (const id of ids) trace?.(id, "flex_request")
        const result = await request("BRANCH_CATALOG_FLEX", {
          organizationId,
          product_id: product,
          candidate_ids: [...ids].join(","),
        })
        if (!live()) return
        const checks = result?.flexChecks
        if (
          result?.ok !== true ||
          result.organizationId !== organizationId ||
          result.productId !== product ||
          typeof result.stopped !== "boolean" ||
          !Array.isArray(checks) ||
          checks.length !== batch.length ||
          !checks.every((c) => c && ids.delete(c.itemId) && states.has(c.state))
        ) {
          trace?.(null, "flex_failed")
          retryAt = Date.now() + 30_000
          return
        }
        const confirmed = []
        for (const { itemId, state } of checks) {
          trace?.(itemId, "flex_" + state)
          if (state !== "active" && state !== "inactive") continue
          const { price, store, sellerId, officialStoreId } = candidates.get(itemId)
          const entry = {
            itemId,
            price,
            store,
            sellerId,
            officialStoreId,
            active: state === "active",
            until: Date.now() + 60_000,
          }
          if (recent.size >= 50) recent.delete(recent.keys().next().value)
          recent.set(itemId, entry)
          confirmed.push(entry)
        }
        if (confirmed.length) apply(confirmed)
        empty = confirmed.length ? 0 : empty + 1
        // Limit a route returning 404 for third-party items. Public reads continue.
        if (result.stopped || checks.some((c) => stop.has(c.state)) || empty >= 2) {
          retryAt = Date.now() + 30_000
          if (offset + batch.length < items.length) trace?.(null, "flex_pause")
          break
        }
      }
    }
    return { scan, clear }
  }
  globalThis.BranchOfferFlex = { create, matches }
})()
