/** The existing shared backend key is required in addition to tenant authorization.
 * No provider credential may be returned to a browser Convex client.
 */
export function requireIntegrationServerKey(provided: string | undefined) {
  const expected = process.env.STORE_SERVER_KEY ?? process.env.TOKEN_ENCRYPTION_KEY
  if (!expected || !provided || provided.length !== expected.length) {
    throw new Error("Acesso de integracao restrito ao servidor.")
  }
  let difference = 0
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ provided.charCodeAt(i)
  }
  if (difference !== 0) throw new Error("Acesso de integracao restrito ao servidor.")
}
