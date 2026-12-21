function retired() {
  return Response.json({ error: "Modulo desativado no BranchCommerce v2." }, { status: 410 })
}

export const GET = retired
export const POST = retired
