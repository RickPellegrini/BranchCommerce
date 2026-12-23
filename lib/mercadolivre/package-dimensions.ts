import { z } from "zod"

const measureSchema = z
  .object({ number: z.number(), unit: z.string().nullish() })
  .nullish()
  .catch(null)
export const packageAttributes = z
  .array(
    z
      .object({
        id: z.string(),
        value_name: z.string().nullish().catch(null),
        value_struct: measureSchema,
        values: z
          .array(z.object({ name: z.string().nullish(), struct: measureSchema }))
          .nullish()
          .catch(null),
      })
      .catch({ id: "", value_name: null, value_struct: null, values: null }),
  )
  .nullish()
  .catch(null)
type PackageAttribute = {
  id: string
  value_name?: string | null
  value_struct?: z.infer<typeof measureSchema>
  values?: { name?: string | null; struct?: z.infer<typeof measureSchema> }[] | null
}
const lengthUnits: Record<string, number> = { cm: 1, mm: 0.1, m: 100, in: 2.54 }
const weightUnits: Record<string, number> = {
  g: 1,
  kg: 1000,
  mg: 0.001,
  lb: 453.59237,
  oz: 28.349523125,
}
type Entries = PackageAttribute[] | null | undefined

function measurement(attributes: Entries, id: string, weight = false) {
  const units = weight ? weightUnits : lengthUnits
  const fallback = id.startsWith("SELLER_PACKAGE_") ? (weight ? "g" : "cm") : ""
  for (const attr of attributes ?? []) {
    if (attr.id !== id) continue
    const value = attr.values?.length === 1 ? attr.values[0] : null
    const parse = (amount: number, unit?: string | null) => {
      const multiplier = units[unit?.toLowerCase().trim() || fallback]
      const result = amount * multiplier
      return Number.isFinite(result) && result > 0 && result <= (weight ? 9999999 : 9999)
        ? Math.ceil(result - 1e-9)
        : null
    }
    for (const structured of [attr.value_struct, value?.struct]) {
      const converted = structured && parse(structured.number, structured.unit)
      if (converted) return converted
    }
    for (const raw of [attr.value_name, value?.name]) {
      const match = raw?.trim().match(/^(\d+(?:[.,]\d+)?)\s*([a-z]+)?$/i)
      if (match) {
        const converted = parse(Number(match[1].replace(",", ".")), match[2])
        if (converted) return converted
      }
    }
  }
  return null
}
function sides(attributes: Entries, prefix: string) {
  const height = measurement(attributes, prefix + "HEIGHT")
  const width = measurement(attributes, prefix + "WIDTH")
  const length =
    measurement(attributes, prefix + "LENGTH") ?? measurement(attributes, prefix + "DEPTH")
  return height && width && length ? [height, width, length] : null
}
function dimensions(attributes: Entries, prefix: string) {
  const sizes = sides(attributes, prefix)
  const grams = measurement(attributes, prefix + "WEIGHT", true)
  return sizes && grams ? sizes.join("x") + "," + grams : null
}
export function packageDimensions(attributes: Entries) {
  return dimensions(attributes, "SELLER_PACKAGE_") ?? dimensions(attributes, "PACKAGE_")
}
export function specificationDimensions(attributes: Entries) {
  return dimensions(attributes, "")
}
export function physicalWeight(attributes: Entries) {
  for (const id of ["SELLER_PACKAGE_WEIGHT", "PACKAGE_WEIGHT", "WEIGHT", "NET_WEIGHT"]) {
    const grams = measurement(attributes, id, true)
    if (grams)
      return {
        grams,
        source: id.includes("PACKAGE_") ? ("package" as const) : ("product" as const),
      }
  }
  return null
}
export function volumeWeight(attributes: Entries) {
  for (const prefix of ["SELLER_PACKAGE_", "PACKAGE_", ""]) {
    const sizes = sides(attributes, prefix)
    if (!sizes) continue
    const grams = Math.ceil((sizes[0] * sizes[1] * sizes[2]) / 6)
    if (grams > 0 && grams <= 9999999)
      return { grams, source: prefix ? ("package" as const) : ("product" as const) }
  }
  return null
}
