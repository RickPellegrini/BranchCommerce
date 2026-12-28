import { allowedPage } from "@/lib/tenant/navigation"
import { canCheckPurchaseLimits } from "@/lib/branch-hunter/stock-access"
import { promises as fs } from "fs"
import path from "path"

import { NextResponse } from "next/server"
import { zipSync } from "fflate"
import extensionManifest from "@/extensions/branch-hunter/manifest.json"

import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { bindExtensionOrigin, extensionOrigin } from "@/lib/branch-hunter/package-origin"

async function collectFiles(
  rootDir: string,
  currentDir: string,
  files: Record<string, Uint8Array>,
) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true })

  for (const entry of entries) {
    const absolutePath = path.join(currentDir, entry.name)

    if (entry.isDirectory()) {
      await collectFiles(rootDir, absolutePath, files)
      continue
    }

    const relativePath = path.relative(rootDir, absolutePath).replace(/\\/g, "/")
    const content = await fs.readFile(absolutePath)
    files[`branch-hunter/${relativePath}`] = new Uint8Array(content)
  }
}

export async function GET(request: Request) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current)
      return NextResponse.json({ ok: false, error: "Empresa nao selecionada." }, { status: 403 })

    if (!allowedPage(current.membership.role, "branchhunter"))
      return NextResponse.json({ ok: false, error: "Acesso restrito." }, { status: 403 })
    const extensionRoot = path.join(process.cwd(), "extensions", "branch-hunter")
    const zipFiles: Record<string, Uint8Array> = {}
    await collectFiles(extensionRoot, extensionRoot, zipFiles)
    let unavailable = false
    const includePilot = await canCheckPurchaseLimits(userId, current.membership, () => {
      unavailable = true
    })
    // A temporary account lookup failure must not permanently downgrade an
    // installation by silently handing the user a different ZIP.
    if (unavailable) {
      return NextResponse.json(
        {
          ok: false,
          error: "A conta não pôde ser confirmada. Tente baixar novamente em instantes.",
        },
        { status: 503, headers: { "Cache-Control": "private, no-store", "Retry-After": "30" } },
      )
    }
    if (!includePilot) {
      // The shared calculator is still usable without the private pilot.
      const pilot = "src/purchase-limits.js"
      delete zipFiles["branch-hunter/" + pilot]
      zipFiles["branch-hunter/manifest.json"] = new TextEncoder().encode(
        JSON.stringify(
          {
            ...extensionManifest,
            content_scripts: extensionManifest.content_scripts.map((group) => ({
              ...group,
              js: group.js.filter((file) => file !== pilot),
            })),
          },
          null,
          2,
        ),
      )
    }
    bindExtensionOrigin(
      zipFiles,
      extensionOrigin(
        {
          VERCEL_ENV: process.env.VERCEL_ENV,
          VERCEL_URL: process.env.VERCEL_URL,
          VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
        },
        request.url,
      ),
    )
    const zipContent = zipSync(zipFiles, { level: 6 })

    return new NextResponse(Buffer.from(zipContent), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="branch-hunter-${extensionManifest.version}.zip"`,
        "X-Branch-Hunter-Version": extensionManifest.version,
        "Cache-Control": "private, no-store, max-age=0",
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes("nao autenticado")) {
      return NextResponse.json({ ok: false, error: "Usuario nao autenticado." }, { status: 401 })
    }
    if (error instanceof Error && error.message.includes("acesso administrativo")) {
      return NextResponse.json(
        { ok: false, error: "Usuario sem acesso administrativo." },
        { status: 403 },
      )
    }

    return NextResponse.json(
      {
        ok: false,
        error: "Falha ao gerar arquivo da extensao.",
        details: error instanceof Error ? error.message : "Erro desconhecido",
      },
      { status: 500 },
    )
  }
}
