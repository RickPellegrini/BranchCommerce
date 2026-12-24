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

const download = document.getElementById("exportLogistics")
download.addEventListener("click", async () => {
  const status = document.getElementById("logisticsStatus")
  download.disabled = true
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const result = await chrome.tabs.sendMessage(
      tab.id,
      { type: "BRANCH_LOGISTICS_REPORT" },
      { frameId: 0 },
    )
    if (!result?.ok || !result.report) {
      status.textContent = "Abra Ver concorrentes nesta aba e espere a conferência terminar."
      return
    }
    const report = result.report
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "branch-logistica-" + (report.catalogo || "consulta") + ".json"
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    status.textContent =
      report.estado === "em andamento"
        ? "Relatório parcial. Para obter o resultado final, baixe de novo quando os indicadores pararem."
        : "Download solicitado. O relatório indica a origem dos dados por anúncio."
  } catch {
    status.textContent = "Recarregue o anúncio no Mercado Livre e abra Ver concorrentes."
  } finally {
    download.disabled = false
  }
})
