type PackageAttribute = {
  id: string
  value_name?: string | null
  value_struct?: { number: number; unit: string } | null
}

// Only package measurements describe the parcel. Product weight alone cannot
// establish the billable weight, which may also depend on volume.
export function packageDimensions(
  attributes: PackageAttribute[] | null | undefined,
): string | null {
  for (const prefix of ["SELLER_PACKAGE_", "PACKAGE_"]) {
    const values = ["HEIGHT", "WIDTH", "LENGTH", "WEIGHT"].map((key, index) => {
      const attr = attributes?.find((entry) => entry.id === prefix + key)
      const unit = index === 3 ? "g" : "cm"
      const structured = attr?.value_struct
      const match = attr?.value_name?.trim().match(/^(\d+(?:[.,]\d+)?)\s*(cm|g)$/i)
      const n =
        structured?.unit.toLowerCase() === unit
          ? structured.number
          : match?.[2].toLowerCase() === unit
            ? Number(match[1].replace(",", "."))
            : NaN
      return Number.isFinite(n) && n > 0 && Number.isSafeInteger(n) ? n : null
    })
    if (values.every((n) => n !== null)) return values.slice(0, 3).join("x") + "," + values[3]
  }
  return null
}
