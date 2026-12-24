import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import manifest from "@/extensions/branch-hunter/manifest.json"

const src = readFileSync("extensions/branch-hunter/src/ml-page-utils.js", "utf8")
type Classify = (url: URL) => "catalog" | "traditional" | null
const { productType, searchType }: { productType: Classify; searchType: Classify } =
  runInNewContext(src + "\nBranchHunterPageUtils", { URL, URLSearchParams })

const ml = "https://www.mercadolivre.com.br"
const click = "https://click1.mercadolivre.com.br/mclics/clicks/external/MLB/count"
const ad = (ref: string, item = "MLB8121196708", wid = item) =>
  click +
  "?pdp_filters=item_id%3A" +
  item +
  "#is_advertising=true&searchVariation=" +
  ref +
  "&type=pad&wid=" +
  wid
const numeric =
  click + "?searchVariation=1234&pdp_filters=item_id%3AMLB9999#searchVariation=1234&type=pad"

describe("Tipo de anúncio do resultado", () => {
  it("carrega o classificador e a barra no pacote da extensão", () => {
    const scripts = manifest.content_scripts[0].js
    expect(scripts).toContain("src/ml-page-utils.js")
    expect(scripts.indexOf("src/search-types.js")).toBeGreaterThan(
      scripts.indexOf("src/ml-page-utils.js"),
    )
  })
  it.each([
    [ml + "/abajur/p/MLB87118999?pdp_filters=item_id%3AMLB8121196708#type=product", "catalog"],
    [ml + "/p/MLB68773047/?attributes=VOLTAGE%3A127V#type=product", "catalog"],
    [
      ml + "/abajur/up/MLBU5232735944?pdp_filters=item_id%3AMLB5251250333#type=product",
      "traditional",
    ],
    [
      "https://produto.mercadolivre.com.br/MLB-3692347128-abajur-_JM?searchVariation=123#type=item",
      "traditional",
    ],
  ])("distingue o destino do plano de tarifas %#", (link, kind) => {
    expect(productType(new URL(link))).toBe(kind)
    expect(searchType(new URL(link))).toBe(kind)
  })

  it.each([
    [ad("MLB87118999"), "catalog"],
    [ad("MLB87064940", "MLB8149998140"), "catalog"],
    [ad("MLBU3938528883", "MLB6723129106"), "traditional"],
    [numeric, "traditional"],
    [numeric.replace("=1234&pd", "=1235&pd"), null],
    [ad("MLB87118999", "MLB123", "MLB222"), null],
    [ad("MLB123", "MLB123"), null],
    [ad("MLB87118999") + "&wid=MLB8121196708", null],
    [ad("MLB87118999") + "&searchVariation=MLBU9999", null],
    [ad("MLB87118999").replace("type=pad", "type=item"), null],
    [ad("MLB87118999").replace("click1.", "click1.example."), null],
    [ad("MLB87118999").replace("/MLB/", "/MLA/"), null],
    [ad(""), null],
    [ad("MLBU123").split("#")[0], null],
    [click + "#type=pad&searchVariation=MLB123", null],
  ])("só usa referências consistentes no patrocinado %#", (link, kind) => {
    expect(productType(new URL(link!))).toBeNull()
    expect(searchType(new URL(link!))).toBe(kind)
  })
  it.each([
    ml + "/ferro/p/MLB68773047/s?quantity=100",
    ml + "/p/MLB68773047/s/?page=2",
    ml + "/ferro/p/MLB68773047/reviews",
    ml + "/up/MLBU123/s",
    ml + "/MLB-1234-exemplo-_JM/s",
    ml + "/noindex/catalog/reviews/MLB123",
    ml + "/abajur?wid=MLB123#type=product",
    ml + "/abajur/p/MLB123%2Fs",
    ml + "/ofertas/loja/algo/p/MLB123",
    "https://lista.mercadolivre.com.br/p/MLB123",
    "https://mercadolivre.com.br.example.org/p/MLB123",
    "https://www.mercadolivre.com.br:8080/p/MLB123",
    "https://example.org@www.mercadolivre.com.br/p/MLB123",
    "http://www.mercadolivre.com.br/p/MLB123",
  ])("não ativa em páginas auxiliares ou não confiáveis %#", (link) => {
    expect(productType(new URL(link))).toBeNull()
    expect(searchType(new URL(link))).toBeNull()
  })
})
