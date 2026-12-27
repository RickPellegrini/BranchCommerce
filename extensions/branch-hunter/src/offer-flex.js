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
      !row.logisticsConflict &&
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
    // Only the active request identity and its failure backoff survive a scan.
    // Results and candidate listings are local to each opening of the dialog.
    let scope,
      retryAt = 0
    function clear() {
      retryAt = 0
      scope = null
    }
    async function scan({ organizationId, product, rows, request, signal, valid, apply, trace }) {
      if (signal.aborted || !valid()) return
      if (!mlb(product) || typeof organizationId !== "string" || !organizationId.trim())
        return clear()
      if (scope?.org !== organizationId || scope.product !== product) clear()
      // A new dialog supersedes pending requests even in the same catalog.
      scope = { org: organizationId, product }
      const current = scope
      const live = () => !signal.aborted && current === scope && valid()
      const candidates = new Map()
      for (const row of rows.slice(0, 50)) {
        const previous = candidates.get(row.itemId)
        if (
          !eligible(row) ||
          row.itemId === product ||
          previous === null ||
          (previous && !matches(row, previous))
        ) {
          candidates.set(row.itemId, null)
          continue
        }
        const { itemId, price, store, sellerId, officialStoreId, logistics } = row
        candidates.set(itemId, { itemId, price, store, sellerId, officialStoreId, logistics })
      }
      const items = [...candidates.values()]
        .filter(Boolean)
        .sort(
          (a, b) => Number(a.logistics === "fulfillment") - Number(b.logistics === "fulfillment"),
        )
      if (!items.length || !live()) return
      if (Date.now() < retryAt) return trace?.(null, "flex_pause")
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
          confirmed.push({
            itemId,
            price,
            store,
            sellerId,
            officialStoreId,
            active: state === "active",
          })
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
