// Private extension storage. No marketplace cookies, seller profiles or raw page data.
const retention = 6 * 60 * 60 * 1000
const ticketLifetime = 5 * 60 * 1000
const validId = (value) => typeof value === "string" && /^MLB\d{1,18}$/.test(value)
const failure = { ok: false, error: "Feche e abra os concorrentes para consultar o histórico." }

function observation(row, at, official = false) {
  const { itemId, price, stock, winner } = row ?? {}
  if (
    !validId(itemId) ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isSafeInteger(Math.round(price * 100)) ||
    Math.round(price * 100) / 100 !== price
  )
    return null
  return {
    itemId,
    at,
    price,
    ...(official && typeof stock === "string" && /^[0-9.]{1,12}(?:–[0-9.]{1,12})?$/.test(stock)
      ? { stock }
      : {}),
    ...(official && winner === true ? { winner: true } : {}),
  }
}

// Newest first. Consecutive identical readings only refresh the observation time.
// A missing listing, stock value or winner signal is never treated as a sale or loss.
export function mergeObservations(previous, incoming, now) {
  const counts = new Map()
  const selected = []
  for (const row of [...incoming, ...previous].sort((a, b) => b.at - a.at)) {
    if (row.at <= now - retention || row.at > now) continue
    const last = counts.get(row.itemId)
    if (
      last &&
      (last.n >= 10 ||
        (last.row.price === row.price &&
          last.row.stock === row.stock &&
          last.row.winner === row.winner))
    )
      continue
    selected.push(row)
    counts.set(row.itemId, { n: (last?.n ?? 0) + 1, row })
    if (selected.length >= 500) break
  }
  return selected
}

// A short, serialized read/write transaction covers pruning and updating. Even when
// browsing different products, old observations are removed on the next access.
function transact(key, incoming, now) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("branch-catalog-history", 1)
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("products", { keyPath: "key" })
      store.createIndex("lastSeen", "lastSeen")
    }
    open.onerror = open.onblocked = () => reject(new Error("Histórico local indisponível"))
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction("products", "readwrite")
      const store = tx.objectStore("products")
      let output = []
      tx.oncomplete = () => resolve(output)
      tx.onabort = () => reject(tx.error)
      db.close()
      const read = store.get(key)
      read.onsuccess = () => {
        if (incoming === null) {
          store.delete(key)
        } else {
          const active = new Set(incoming.map((row) => row.itemId))
          const entries = mergeObservations(read.result?.entries ?? [], incoming, now)
          output = entries.filter((row) => active.has(row.itemId))
          if (entries.length) store.put({ key, entries, lastSeen: entries[0].at })
        }
        let kept = 0
        const scan = store.index("lastSeen").openCursor(null, "prev")
        scan.onsuccess = () => {
          const cursor = scan.result
          if (!cursor) return
          const product = cursor.value
          if (kept >= 100 || product.lastSeen <= now - retention || product.lastSeen > now) {
            cursor.delete()
          } else {
            kept++
            const entries = product.entries.filter((row) => row.at > now - retention)
            if (entries.length !== product.entries.length) cursor.update({ ...product, entries })
          }
          cursor.continue()
        }
      }
    }
  })
}

function documentKey(sender) {
  if (
    !Number.isInteger(sender.tab?.id) ||
    sender.tab.id < 0 ||
    sender.tab.incognito ||
    !sender.documentId
  )
    return null
  return sender.tab.id + "/" + sender.documentId
}

// Only a successful authenticated catalog response can establish a scope. A ticket
// lives in the worker and is bound to one tab and document, never a user-picked key.
export function createCatalogHistory(storage = transact) {
  const tickets = new Map()
  const issue = (result, params, sender) => {
    const { historyScope, ...response } = result
    const { organizationId, productId } = result
    const owner = documentKey(sender)
    const now = Date.now()
    for (const [id, ticket] of tickets) {
      if (ticket.expires <= now || ticket.owner === owner) tickets.delete(id)
    }
    const variant = params.variation_id == null ? "" : String(params.variation_id)
    if (
      !owner ||
      !result.ok ||
      typeof historyScope !== "string" ||
      !/^[\w-]{16,128}$/.test(historyScope) ||
      typeof organizationId !== "string" ||
      !organizationId ||
      !validId(productId) ||
      (params.organizationId && params.organizationId !== organizationId) ||
      (params.product_id && params.product_id !== productId) ||
      (variant && (!/^\d{1,18}$/.test(variant) || !validId(params.item_id))) ||
      !Array.isArray(result.offers)
    )
      return response
    const key = JSON.stringify([
      historyScope,
      organizationId,
      productId,
      variant ? params.item_id : "",
      variant,
    ])
    const official = new Map()
    for (const offer of result.offers) {
      const entry = observation(offer, now, true)
      if (entry) official.set(entry.itemId, entry)
    }
    if (tickets.size >= 64) tickets.delete(tickets.keys().next().value)
    const historyTicket = crypto.randomUUID()
    tickets.set(historyTicket, { key, owner, official, at: now, expires: now + ticketLifetime })
    return { ...response, historyTicket }
  }
  const access = async (params, sender) => {
    const ticket = tickets.get(params.ticket)
    const now = Date.now()
    if (!ticket || ticket.owner !== documentKey(sender) || ticket.expires <= now) return failure
    if (params.close === true) {
      tickets.delete(params.ticket)
      return { ok: true }
    }
    if (params.clear === true) {
      for (const [id, other] of tickets) if (other.key === ticket.key) tickets.delete(id)
      await storage(ticket.key, null, now)
      return { ok: true, history: [] }
    }
    if (!ticket.official || !Array.isArray(params.rows) || params.rows.length > 500) return failure
    const rows = new Map()
    for (const input of params.rows) {
      const entry = observation(input, ticket.at)
      if (entry) rows.set(entry.itemId, ticket.official.get(entry.itemId) ?? entry)
    }
    ticket.official = null
    const history = await storage(ticket.key, [...rows.values()], now)
    if (tickets.get(params.ticket) !== ticket) return failure
    return { ok: true, history }
  }
  return { issue, access }
}
