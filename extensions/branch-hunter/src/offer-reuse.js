// The caller supplies only a matched individual buy box. No cross-tab state,
// storage, DOM references, stock values or seller display names.
;(() => {
  const lifetime = 15 * 60_000
  const capacity = 50
  const modes = new Set([
    "fulfillment",
    "cross_docking",
    "xd_drop_off",
    "drop_off",
    "turbo",
    "me1",
    "custom",
  ])
  const listing = (id) => typeof id === "string" && /^MLB[1-9]\d{0,17}$/.test(id)
  const seller = (id) => id == null || (typeof id === "string" && /^[1-9]\d{0,17}$/.test(id))
  const label = (value) => typeof value === "string" && value.trim().length > 0
  const fields = ["organizationId", "product", "link", "variant", "destination"]
  const conflict = (data) => data.unclearMode || data.logisticsConflict || data.flexConflict
  function compatible(row, signal) {
    if (!signal || conflict(signal) || (signal.flexActive != null && signal.flexActive !== true))
      return false
    if (!seller(signal.sellerId) || (row.sellerId && row.sellerId !== signal.sellerId)) return false
    const type = signal.logistics
    if (type != null && !modes.has(type)) return false
    if (row.logistics && type && row.logistics !== type) return false
    if (row.flexActive != null && signal.flexActive != null && signal.flexActive !== row.flexActive)
      return false
    const mode = type || row.logistics
    if (mode === "turbo" && row.flexActive === false) return false
    if (
      (mode === "me1" || mode === "custom") &&
      (signal.me2 || row.me2 || signal.flexActive || row.flexActive)
    )
      return false
    return !!type || signal.flexActive === true
  }

  function create() {
    const entries = new Map()
    // Keep one exact context in the isolated tab only until the last entry
    // expires. Never export the destination label or derive a short hash.
    let context = null
    function remove(id) {
      const entry = entries.get(id)
      if (!entry) return
      clearTimeout(entry.timer)
      entries.delete(id)
      if (!entries.size) context = null
    }
    function clear() {
      for (const id of entries.keys()) remove(id)
    }
    function validate(scope, row) {
      if (context && fields.some((k) => scope?.[k] !== context[k])) clear()
      if (
        !scope ||
        !listing(scope.product) ||
        !label(scope.organizationId) ||
        !label(scope.destination) ||
        typeof scope.variant !== "string" ||
        !label(scope.link)
      )
        return false
      if (!row || !listing(row.itemId) || row.itemId === scope.product) return false
      if (
        !Number.isFinite(row.price) ||
        row.price <= 0 ||
        !label(row.store) ||
        !seller(row.sellerId) ||
        !seller(row.officialStoreId) ||
        row.variationId != null ||
        row.variation_id != null ||
        row.ignoreMain ||
        row.ignoreShipping ||
        row.deliveryBlocked ||
        row.canBuy === false ||
        conflict(row)
      ) {
        remove(row.itemId)
        return false
      }
      return true
    }
    function get(scope, row) {
      if (!validate(scope, row)) return null
      const entry = entries.get(row.itemId)
      if (!entry) return null
      const age = Date.now() - entry.at
      if (
        age < 0 ||
        age >= lifetime ||
        row.price !== entry.price ||
        row.store !== entry.store ||
        (row.officialStoreId ?? null) !== entry.officialStoreId ||
        !compatible(row, entry.signal)
      ) {
        remove(row.itemId)
        return null
      }
      return { ...entry.signal }
    }
    function set(scope, row, service) {
      if (!validate(scope, row)) return false
      const id = row.itemId
      remove(id)
      if (!service || (service.itemId != null && service.itemId !== id)) return false
      // A verified PDP may supply a seller ID absent from the public list.
      const owner = service.sellerId ?? row.sellerId
      if (!compatible(row, { ...service, sellerId: owner })) return false
      if (entries.size >= capacity) remove(entries.keys().next().value)
      context ??= Object.fromEntries(fields.map((k) => [k, scope[k]]))
      entries.set(id, {
        at: Date.now(),
        price: row.price,
        store: row.store,
        officialStoreId: row.officialStoreId ?? null,
        signal: {
          ...(owner ? { sellerId: owner } : {}),
          logistics: service.logistics ?? null,
          flexActive: service.flexActive === true ? true : null,
          me2: service.me2 === true,
        },
        timer: setTimeout(() => remove(id), lifetime),
      })
      return true
    }
    return Object.freeze({ get, set, clear })
  }

  globalThis.BranchOfferReuse = Object.freeze({ create })
})()
