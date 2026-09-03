import { describe, expect, it } from "vitest"

import { mapMlItemToStockSyncListing } from "./stock-sync"

describe("mapMlItemToStockSyncListing", () => {
  it("uses the single variation SKU when the root item has no seller custom field", () => {
    const listing = mapMlItemToStockSyncListing({
      id: "MLB123",
      title: "Kit 3 Overgrip",
      price: 71,
      available_quantity: 20,
      seller_custom_field: null,
      shipping: { logistic_type: "xd_drop_off" },
      variations: [
        {
          id: 987,
          seller_custom_field: "overhexa",
          available_quantity: 20,
        },
      ],
    })

    expect(listing).toMatchObject({
      mlItemId: "MLB123",
      sku: "overhexa",
      availableQuantity: 20,
      logisticType: "xd_drop_off",
      status: "active",
      skipAutoCreate: false,
    })
  })

  it("uses the SELLER_SKU attribute when Mercado Livre omits seller_custom_field", () => {
    const listing = mapMlItemToStockSyncListing({
      id: "MLB7543240642",
      title: "Bolas De Beach Tennis X-trust Pro",
      price: 79.98,
      available_quantity: 9,
      seller_custom_field: null,
      attributes: [{ id: "SELLER_SKU", value_name: "tubobtxt" }],
    })

    expect(listing.sku).toBe("tubobtxt")
  })

  it("marks classic catalog mirrors so stock sync can skip auto creation", () => {
    const listing = mapMlItemToStockSyncListing({
      id: "MLB456",
      title: "Regulador De Gas",
      price: 44.29,
      available_quantity: 30,
      catalog_product_id: "MLB123CAT",
      catalog_listing: false,
    })

    expect(listing.skipAutoCreate).toBe(true)
  })
})
