// React 19 ref callback. Tables can arrive after the workspace shell and change
// size when a drawer opens. Only add a tab stop while horizontal scrolling is
// needed. Preserve regions that a screen already names or controls itself.
export function scrollableTables(root: HTMLElement | null) {
  if (!root || typeof ResizeObserver === "undefined") return
  const observed = new Map<HTMLTableElement, HTMLElement>()
  const managed = new Set<HTMLElement>()
  const restore = (box: HTMLElement) => {
    if (!managed.delete(box)) return
    box.removeAttribute("tabindex")
    box.removeAttribute("role")
    box.removeAttribute("aria-label")
  }
  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const table = target instanceof HTMLTableElement ? target : target.querySelector("table")
      const box = table && observed.get(table)
      if (!table || !box) continue
      if (box.scrollWidth <= box.clientWidth + 1) {
        restore(box)
        continue
      }
      if (managed.has(box) || box.matches("[tabindex], [role], [aria-label], [aria-labelledby]"))
        continue
      const name =
        table.getAttribute("aria-label") ||
        table.caption?.textContent?.trim() ||
        Array.from(table.querySelectorAll("thead th"), (th) => th.textContent?.trim())
          .filter(Boolean)
          .slice(0, 3)
          .join(", ")
      box.tabIndex = 0
      box.setAttribute("role", "region")
      box.setAttribute(
        "aria-label",
        (name || "Tabela") + ". Role para os lados para ver todas as colunas.",
      )
      managed.add(box)
    }
  })
  function watch(table: HTMLTableElement) {
    const box = table.parentElement
    if (
      !box ||
      observed.has(table) ||
      !["auto", "scroll"].includes(getComputedStyle(box).overflowX)
    )
      return
    observed.set(table, box)
    resize.observe(table)
    resize.observe(box)
  }
  const changes = new MutationObserver((entries) => {
    for (const [table, box] of observed) {
      if (root!.contains(table) && table.parentElement === box) continue
      resize.unobserve(box)
      resize.unobserve(table)
      restore(box)
      observed.delete(table)
    }
    for (const entry of entries)
      for (const node of entry.addedNodes) {
        if (node instanceof HTMLTableElement) watch(node)
        else if (node instanceof HTMLElement) node.querySelectorAll("table").forEach(watch)
      }
  })
  root.querySelectorAll("table").forEach(watch)
  changes.observe(root, { childList: true, subtree: true })
  return () => {
    changes.disconnect()
    resize.disconnect()
    managed.forEach(restore)
  }
}
