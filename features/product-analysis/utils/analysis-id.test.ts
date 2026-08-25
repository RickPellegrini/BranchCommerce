import { describe, expect, it } from "vitest"

import {
  classifyMercadoLivreAnalysisId,
  extractMercadoLivreAnalysisId,
  normalizeMercadoLivreAnalysisId,
} from "./analysis-id"

describe("analysis id helpers", () => {
  it("extracts MLBU user product IDs from Mercado Livre URLs", () => {
    const url =
      "https://www.mercadolivre.com.br/bola-de-padel-xtrust-kit-com-6-bolas/up/MLBU3746150682#polycard_client=search-desktop"

    expect(extractMercadoLivreAnalysisId(url)).toBe("MLBU3746150682")
  })

  it("prefers the wid item ID when a user product URL carries the sellable listing", () => {
    const url =
      "https://www.mercadolivre.com.br/kit-com-5-overgrip-xtrust-perfurado-cores-sortidas/up/MLBU3652269113#polycard_client=search-desktop&wid=MLB4345938317&sid=search"

    expect(extractMercadoLivreAnalysisId(url)).toBe("MLB4345938317")
  })

  it("uses the user product ID when a MLBU URL does not expose a wid", () => {
    const url =
      "https://www.mercadolivre.com.br/kit-com-5-overgrip-xtrust-perfurado-cores-sortidas/up/MLBU3652269113#polycard_client=search-desktop&be_origin=backend&overlay_label=not_apply"

    expect(extractMercadoLivreAnalysisId(url)).toBe("MLBU3652269113")
  })

  it("prefers wid over catalog IDs in /p URLs copied from recommendations", () => {
    const url =
      "https://www.mercadolivre.com.br/grill-e-sanduicheira-britania-crome-inox-750w/p/MLB22696282#polycard_client=recommendations_home_second-best-navigation-trend-recommendations&wid=MLB3524130704&sid=recos"

    expect(extractMercadoLivreAnalysisId(url)).toBe("MLB3524130704")
  })

  it("understands markdown-escaped URL parameters copied from chat", () => {
    const url =
      "https://www.mercadolivre.com.br/kit-com-5-overgrip-xtrust-perfurado-cores-sortidas/up/MLBU3652269113#polycard_client=search-desktop\\&wid=MLB4345938317\\&sid=search"

    expect(extractMercadoLivreAnalysisId(url)).toBe("MLB4345938317")
  })

  it("normalizes classic item IDs", () => {
    expect(normalizeMercadoLivreAnalysisId("MLB-3746150682")).toBe("MLB3746150682")
  })

  it("keeps catalog product IDs distinct from item IDs", () => {
    expect(normalizeMercadoLivreAnalysisId("MLB-P-123456")).toBe("MLB-P-123456")
    expect(classifyMercadoLivreAnalysisId("MLB-P-123456")).toBe("catalog_product")
  })

  it("classifies MLBU IDs as user products", () => {
    expect(classifyMercadoLivreAnalysisId("MLBU3746150682")).toBe("user_product")
  })
})
