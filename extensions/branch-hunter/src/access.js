// Runs in the isolated extension world. An access check carries no page or product data.
;(() => {
  globalThis.watchBranchAccess = (onChange, { includePreferences = false } = {}) => {
    let stopped = false
    let inflight = false
    let pending = false
    let current
    const check = async () => {
      if (stopped || inflight || document.hidden) return
      inflight = true
      let next = null
      let hunterProfile, preferences
      try {
        const result = await chrome.runtime.sendMessage({ type: "BRANCH_ACCESS", params: {} })
        if (result?.ok && typeof result.organizationId === "string" && result.organizationId) {
          next = result.organizationId
          if (includePreferences) {
            hunterProfile = result.hunterProfile
            preferences = result.preferences
          }
        }
      } catch {
        // Losing the app tab, authentication or the worker locks all controls.
      }
      inflight = false
      if (stopped) return
      // A save can race an older access request. Only apply the revalidated response.
      if (pending) {
        pending = false
        return check()
      }
      const signature = JSON.stringify([next, hunterProfile, preferences])
      if (signature === current) return
      current = signature
      if (includePreferences) onChange(next, hunterProfile, preferences)
      else onChange(next)
    }
    const onMessage = (message, sender, respond) => {
      if (
        message?.type !== "BRANCH_PREFERENCES_CHANGED" ||
        sender?.id !== chrome.runtime.id ||
        sender.url !== chrome.runtime.getURL("popup/popup.html")
      )
        return
      if (inflight) pending = true
      else void check()
      respond?.({ ok: true })
    }
    if (includePreferences) chrome.runtime.onMessage.addListener(onMessage)
    globalThis.addEventListener?.("focus", check)
    document.addEventListener?.("visibilitychange", check)
    const timer = globalThis.setInterval?.(check, 60000)
    void check()
    return () => {
      stopped = true
      if (includePreferences) chrome.runtime.onMessage.removeListener(onMessage)
      globalThis.removeEventListener?.("focus", check)
      document.removeEventListener?.("visibilitychange", check)
      if (timer !== undefined) clearInterval(timer)
    }
  }
})()
