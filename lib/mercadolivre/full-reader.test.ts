import { afterEach, expect, it, vi } from "vitest"
import { fullBatchReader, loader } from "./full-reader"
afterEach(() => {
  vi.unstubAllGlobals()
})
it("lê um inventário uma vez por ciclo, mesmo em quatro anúncios, e isola contas", async () => {
  const request = vi.fn(
    async (): Promise<Response> => Response.json({ sequence: request.mock.calls.length }),
  )
  vi.stubGlobal("fetch", request)
  const inv = "/inventories/TEST/stock/fulfillment"
  const batch = fullBatchReader(loader("testing-a"))
  const results = await Promise.all([batch(inv), batch(inv), batch(inv), batch(inv)])
  expect(results.map((x) => x.sequence)).toEqual([1, 1, 1, 1])
  expect(await fullBatchReader(loader("testing-b"))(inv)).toEqual({ sequence: 2 })
  expect(await fullBatchReader(loader("testing-a"))(inv)).toEqual({ sequence: 3 })
  const path = "/stock/fulfillment/operations/search?scroll=abc"
  await batch(path)
  await batch(path)
  await batch("/orders/123")
  await batch("/orders/123")
  expect(request).toHaveBeenCalledTimes(7)
})
it("preserva a falha de leitura para todos os anúncios do lote e tenta novamente no próximo ciclo", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ available_quantity: 3 }))
  vi.stubGlobal("fetch", request)
  const inv = "/inventories/INV/stock/fulfillment"
  const batch = fullBatchReader(loader("testing-a"))
  await expect(batch(inv)).rejects.toMatchObject({ status: 429 })
  await expect(batch(inv)).rejects.toMatchObject({ status: 429 })
  expect(request).toHaveBeenCalledOnce()
  await expect(fullBatchReader(loader("testing-a"))(inv)).resolves.toEqual({
    available_quantity: 3,
  })
})
