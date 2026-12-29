// Chrome shares the extension origin between the toolbar and its service worker.
// The server supplies an opaque key for the active membership, never an email.
export const initial = Object.freeze({ taxRate: 0, packaging: 0, listing: "auto" })

export function isProfile(key) {
  return typeof key === "string" && /^[a-f0-9]{64}$/.test(key)
}

export function validAmount(value, max) {
  return Number.isFinite(value) && value >= 0 && value <= max && Number(value.toFixed(2)) === value
}

function clean(values) {
  const { taxRate, packaging, listing } = values ?? {}
  if (
    !validAmount(taxRate, 100) ||
    !validAmount(packaging, 999999.99) ||
    !["auto", "gold_special", "gold_pro"].includes(listing)
  )
    throw new Error("Confira os valores da calculadora.")
  return { taxRate, packaging, listing }
}

function transact(profile, mode, action) {
  return new Promise((resolve, reject) => {
    if (!isProfile(profile)) throw new Error("Perfil inválido.")
    const open = indexedDB.open("branch-hunter-preferences", 1)
    open.onupgradeneeded = () => open.result.createObjectStore("profiles")
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(new Error("Armazenamento ocupado."))
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction("profiles", mode)
        tx.onabort = () => reject(tx.error)
        const request = action(tx.objectStore("profiles"))
        tx.oncomplete = () => resolve(request.result)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function readPreferences(profile) {
  const value = await transact(profile, "readonly", (store) => store.get(profile))
  return value === undefined ? null : clean(value)
}

export async function savePreferences(profile, values) {
  const safe = values === null ? null : clean(values)
  await transact(profile, "readwrite", (store) =>
    safe === null ? store.delete(profile) : store.put(safe, profile),
  )
}
