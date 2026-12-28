// Runs in the isolated extension world. An access check carries no page or product data.
;(() => {
  globalThis.watchBranchAccess = (onChange) => {
    let stopped = false
    let inflight = false
    let current
    const check = async () => {
      if (stopped || inflight || document.hidden) return
      inflight = true
      let next = null
      try {
        const result = await chrome.runtime.sendMessage({ type: "BRANCH_ACCESS", params: {} })
        if (result?.ok && typeof result.organizationId === "string" && result.organizationId)
          next = result.organizationId
      } catch {
        // Losing the app tab, authentication or the worker locks all controls.
      }
      inflight = false
      if (stopped || next === current) return
      current = next
      onChange(current)
    }
    globalThis.addEventListener?.("focus", check)
    document.addEventListener?.("visibilitychange", check)
    const timer = globalThis.setInterval?.(check, 60000)
    void check()
    return () => {
      stopped = true
      globalThis.removeEventListener?.("focus", check)
      document.removeEventListener?.("visibilitychange", check)
      if (timer !== undefined) clearInterval(timer)
    }
  }
})()
