type PackageAttribute = {
  id: string
  value_name?: string | null
  value_struct?: { number: number; unit: string | null } | null
}

const lengthUnits: Record<string, number> = { cm: 1, mm: 0.1, m: 100, in: 2.54 }
const weightUnits: Record<string, number> = {
  g: 1,
  kg: 1000,
  mg: 0.001,
  lb: 453.59237,
  oz: 28.349523125,
}

function measurement(attribute: PackageAttribute | undefined, units: Record<string, number>) {
  const structured = attribute?.value_struct
  const match = attribute?.value_name?.trim().match(/^(\d+(?:[.,]\d+)?)\s*([a-z]+)$/i)
  const convert = (number: number, unit: string | null | undefined) => {
    const factor = units[unit?.trim().toLowerCase() ?? ""]
    const result = number * factor
    return Number.isFinite(result) && result > 0 && result <= 10_000_000 ? Math.ceil(result) : null
  }
  return (
    (structured && convert(structured.number, structured.unit)) ||
    (match ? convert(Number(match[1].replace(",", ".")), match[2]) : null)
  )
}

// Only explicit package measurements describe the parcel.
export function packageDimensions(
  attributes: PackageAttribute[] | null | undefined,
): string | null {
  for (const prefix of ["SELLER_PACKAGE_", "PACKAGE_"]) {
    const values = ["HEIGHT", "WIDTH", "LENGTH", "WEIGHT"].map((key, index) =>
      measurement(
        attributes?.find((entry) => entry.id === prefix + key),
        index === 3 ? weightUnits : lengthUnits,
      ),
    )
    if (values.every((n) => n !== null)) return values.slice(0, 3).join("x") + "," + values[3]
  }
  return null
}

// Catalog technical specifications can support a provisional simulation when
// package measurements are absent. They do not describe the packed parcel.
export function specificationDimensions(
  attributes: PackageAttribute[] | null | undefined,
): string | null {
  const find = (...ids: string[]) => attributes?.find((entry) => ids.includes(entry.id))
  const values = [
    measurement(find("HEIGHT"), lengthUnits),
    measurement(find("WIDTH"), lengthUnits),
    measurement(find("LENGTH", "DEPTH"), lengthUnits),
    measurement(find("WEIGHT"), weightUnits),
  ]
  return values.every((n) => n !== null) ? values.slice(0, 3).join("x") + "," + values[3] : null
}

// A single weight is useful for a provisional scenario, but cannot establish
// volumetric or billable weight without the parcel dimensions.
export function physicalWeight(attributes: PackageAttribute[] | null | undefined) {
  for (const id of ["SELLER_PACKAGE_WEIGHT", "PACKAGE_WEIGHT", "WEIGHT"]) {
    const grams = measurement(
      attributes?.find((a) => a.id === id),
      weightUnits,
    )
    if (grams != null)
      return { grams, source: id === "WEIGHT" ? ("product" as const) : ("package" as const) }
  }
  return null
}
