export async function GET() {
  return Response.json({ error: "Diagnostico desativado nesta versao." }, { status: 410 })
}
