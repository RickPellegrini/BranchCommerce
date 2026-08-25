import { describe, expect, it } from "vitest"

import {
  buildListingDiagnostics,
  buildPrePurchaseDecision,
  buildSkuMarginSummaries,
  classifyOrderMargin,
  type ListingDiagnosticListing,
  type ListingDiagnosticProduct,
} from "./intelligence"

describe("classifyOrderMargin", () => {
  it("classifies healthy orders", () => {
    const result = classifyOrderMargin({
      netProfit: 35,
      contributionMargin: 25,
      productCost: 60,
    })

    expect(result.status).toBe("healthy")
  })

  it("classifies low margin orders", () => {
    const result = classifyOrderMargin({
      netProfit: 8,
      contributionMargin: 8,
      productCost: 50,
    })

    expect(result.status).toBe("low_margin")
  })

  it("classifies loss orders", () => {
    const result = classifyOrderMargin({
      netProfit: -5,
      contributionMargin: -4,
      productCost: 50,
    })

    expect(result.status).toBe("loss")
  })

  it("classifies missing cost before margin checks", () => {
    const result = classifyOrderMargin({
      netProfit: 100,
      contributionMargin: 80,
      productCost: 0,
    })

    expect(result.status).toBe("missing_cost")
  })
})

describe("buildListingDiagnostics", () => {
  const productById = new Map<string, ListingDiagnosticProduct>([
    ["MLB123", { quantity: 0, minStock: 1, unitCost: 35 }],
    ["MLB456", { quantity: 3, minStock: 1, unitCost: 40 }],
    ["MLB789", { quantity: 2, minStock: 5, unitCost: 0 }],
  ])

  function resolveProduct(listing: ListingDiagnosticListing) {
    return productById.get(listing.id)
  }

  it("detects active listings without stock", () => {
    const diagnostics = buildListingDiagnostics({
      listings: [
        {
          id: "MLB123",
          title: "Produto ativo sem estoque",
          status: "active",
          price: 100,
          availableQuantity: 0,
          soldQuantity: 1,
          sku: "SKU-1",
        },
      ],
      catalogRows: [],
      resolveProduct,
    })

    expect(diagnostics.some((diagnostic) => diagnostic.id === "listings-without-stock")).toBe(true)
  })

  it("detects paused listings with stock", () => {
    const diagnostics = buildListingDiagnostics({
      listings: [
        {
          id: "MLB456",
          title: "Produto pausado com estoque",
          status: "paused",
          price: 120,
          availableQuantity: 0,
          soldQuantity: 3,
          sku: "SKU-2",
        },
      ],
      catalogRows: [],
      resolveProduct,
    })

    expect(diagnostics.some((diagnostic) => diagnostic.id === "paused-with-stock")).toBe(true)
  })

  it("detects listings without product or cost", () => {
    const diagnostics = buildListingDiagnostics({
      listings: [
        {
          id: "MLB789",
          title: "Produto sem custo",
          status: "active",
          price: 90,
          availableQuantity: 4,
          soldQuantity: 2,
          sku: "SKU-3",
        },
        {
          id: "MLB999",
          title: "Produto sem vinculo",
          status: "active",
          price: 80,
          availableQuantity: 2,
          soldQuantity: 1,
          sku: "SKU-4",
        },
      ],
      catalogRows: [],
      resolveProduct,
    })

    const diagnostic = diagnostics.find((item) => item.id === "listings-without-cost")
    expect(diagnostic?.title).toContain("2 anuncio")
  })
})

describe("buildPrePurchaseDecision", () => {
  it("calculates the maximum supplier cost for the target margin", () => {
    const decision = buildPrePurchaseDecision({
      supplierCost: 40,
      salePrice: 100,
      feePercent: 16,
      totalCosts: 72,
      netProfit: 28,
      netMargin: 28,
      targetMargin: 20,
    })

    expect(decision.status).toBe("buy")
    expect(decision.maxSupplierCost).toBe(48)
    expect(decision.safetyGap).toBe(8)
  })
})

describe("buildSkuMarginSummaries", () => {
  it("ranks SKU/listing summaries by profit and classifies health", () => {
    const summaries = buildSkuMarginSummaries([
      {
        productId: "MLB1",
        productName: "Produto prejuizo",
        sku: "A",
        mlbId: "MLB1",
        revenue: 100,
        quantitySold: 1,
        cogs: 80,
        feesAndShipping: 30,
        totalCost: 110,
        profit: -10,
        marginPercent: -10,
      },
      {
        productId: "MLB2",
        productName: "Produto campeao",
        sku: "B",
        mlbId: "MLB-2",
        revenue: 200,
        quantitySold: 2,
        cogs: 80,
        feesAndShipping: 50,
        totalCost: 130,
        profit: 70,
        marginPercent: 35,
      },
    ])

    expect(summaries[0]?.productName).toBe("Produto campeao")
    expect(summaries[0]?.status).toBe("healthy")
    expect(summaries[1]?.status).toBe("loss")
  })
})
