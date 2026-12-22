document.getElementById("open").addEventListener("click", async () => {
  const status = document.getElementById("status")
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const result = await chrome.tabs.sendMessage(tab.id, { type: "BRANCH_OPEN_CALCULATOR" })
    if (!result?.ok) throw new Error()
    window.close()
  } catch {
    status.textContent = "Abra ou recarregue uma página de produto do Mercado Livre."
  }
})
