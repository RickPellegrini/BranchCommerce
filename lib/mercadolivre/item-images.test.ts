import { describe, it, expect, vi } from "vitest"
import { resolveItemImages, normalizeItemId, mlImageUrl } from "./item-images"
const photo = "https://http2.mlstatic.com/D_NQ_NP_12345.jpg"
describe("Mercado Livre item images", () => {
  it("normalizes IDs and preserves only API CDN addresses", () => {
    expect(normalizeItemId("mlb-123")).toBe("MLB123")
    expect(mlImageUrl(photo.replace("https:", "http:"))).toBe(photo)
    expect(mlImageUrl("https://mlstatic.com.evil.test/pic.jpg")).toBeNull()
  })
  it("uses individual item endpoint when bulk fails", async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path.startsWith("/items/bulk")) throw Error("unavailable")
      return { id: "MLB123", seller_id: 99, pictures: [{ secure_url: photo }] }
    })
    expect(await resolveItemImages(["MLB-123"], "99", fetch)).toEqual({ MLB123: photo })
    expect(fetch).toHaveBeenCalledWith("/items/MLB123")
  })
  it("keeps a successful batch and retrieves missing items individually without cross-seller data", async () => {
    const fetch = vi.fn(async (path: string) =>
      path.startsWith("/items/bulk")
        ? [
            { status_code: 200, body: { id: "MLB123", seller_id: 99, secure_thumbnail: photo } },
            { status_code: 404, body: { error: "not found" } },
          ]
        : { id: "MLB456", seller_id: 100, thumbnail: photo },
    )
    expect(await resolveItemImages(["MLB123", "MLB456"], "99", fetch)).toEqual({ MLB123: photo })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
