import { readdirSync, readFileSync } from "node:fs"
import { posix } from "node:path"
import ts from "typescript"
import { expect, it } from "vitest"
import { routes } from "./navigation"

// Static check only. Never import an app entrypoint or contact an integration.
// BRANCH_ROUTE_REPORT=1 npx vitest run --reporter=verbose lib/tenant/route-integrity.test.ts
const extension = "extensions/branch-hunter"
const origin = "https://branchcommercehub.com"
const files = new Set(
  ["app", "components", "features", "lib", "convex", extension + "/src", extension + "/popup"]
    .flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" }).map(
        (name) => dir + "/" + name.replaceAll("\\", "/"),
      ),
    )
    .filter(
      (file) =>
        /\.[cm]?[jt]sx?$|\.html$/.test(file) &&
        !/(?:\.(?:test|spec|d)\.|\/_generated\/|\/__tests__\/)/.test(file),
    ),
)
const endpoints = new Map<string, { file: string; methods: Set<string>; retired: boolean }>()
const links: { source: string; path: string; method?: string }[] = []
const active = new Set<string>()

function matches(pattern: string, pathname: string) {
  const parts = pathname.split("/")
  const segments = pattern.split("/")
  for (const [i, segment] of segments.entries()) {
    if (segment.startsWith("[[...")) return true
    if (segment.startsWith("[...")) return !!parts[i]
    if (segment.startsWith("[") ? !parts[i] : segment !== parts[i]) return false
  }
  return parts.length === segments.length
}

function add(source: string, value: string, method?: string) {
  if (
    /\s/.test(value) ||
    value.startsWith("//") ||
    (!value.startsWith("/") && !value.startsWith(origin + "/"))
  )
    return
  const url = new URL(value, origin)
  if (url.origin !== origin) return
  links.push({ source, path: url.pathname.replace(/\/$/, "") || "/", method })
  const next = url.searchParams.get("redirect_url")
  if (next?.startsWith("/") && !next.startsWith("//"))
    links.push({ source, path: next.split(/[?#]/)[0] })
}

function fetchMethod(node: ts.Node) {
  let parent = node.parent
  while (ts.isBinaryExpression(parent) || ts.isParenthesizedExpression(parent))
    parent = parent.parent
  if (
    !ts.isCallExpression(parent) ||
    !ts.isIdentifier(parent.expression) ||
    parent.expression.text !== "fetch"
  )
    return
  const options = parent.arguments[1]
  if (!options) return "GET"
  if (!ts.isObjectLiteralExpression(options) || options.properties.some(ts.isSpreadAssignment))
    return
  const method = options.properties.find((p) => p.name?.getText() === "method")
  if (!method) return "GET"
  if (ts.isPropertyAssignment(method) && ts.isStringLiteral(method.initializer))
    return method.initializer.text
}

function dependency(file: string, specifier: string) {
  if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return
  const base = specifier.startsWith("@/")
    ? specifier.slice(2)
    : posix.join(posix.dirname(file), specifier)
  const resolved = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"]
    .map((s) => base + s)
    .find((f) => files.has(f))
  if (resolved) active.add(resolved)
}

function inspect(file: string) {
  const text = readFileSync(file, "utf8")
  if (file.endsWith(".html")) {
    for (const match of text.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) add(file, match[1], "GET")
    return
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const ui = /^(app\/(?!api\/)|components\/|features\/|convex\/onboardingMailCopy\.)/.test(file)
  const statuses: boolean[] = []
  function visit(node: ts.Node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (ts.isImportDeclaration(node) ? !node.importClause?.isTypeOnly : !node.isTypeOnly)
        dependency(file, node.moduleSpecifier.text)
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      ts.isStringLiteral(node.arguments[0])
    )
      dependency(file, node.arguments[0].text)
    if (file.startsWith("app/api/") && ts.isReturnStatement(node))
      statuses.push(/\bstatus\s*:\s*410\b/.test(node.getText(source)))
    if (
      (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) &&
      !ts.isLiteralTypeNode(node.parent)
    ) {
      let value = ts.isTemplateExpression(node)
        ? node.head.text +
          node.templateSpans
            .map(
              ({ expression, literal }) =>
                (expression.getText(source) === "origin" ? origin : "param") + literal.text,
            )
            .join("")
        : node.text
      const parent = node.parent
      // A bare slash also occurs in dates, units and other formatting.
      if (
        value === "/" &&
        !ts.isJsxAttribute(parent) &&
        !ts.isPropertyAssignment(parent) &&
        !(ts.isCallExpression(parent) && parent.expression.getText(source) === "redirect")
      )
        return
      if (
        value.endsWith("/") &&
        ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind === ts.SyntaxKind.PlusToken
      )
        value += "param"
      const local =
        ts.isNewExpression(parent) &&
        parent.expression.getText(source) === "URL" &&
        parent.arguments?.[1]?.getText(source) === "request.url"
      const suffix =
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.PlusToken &&
        parent.right === node
      const comparison =
        ts.isCallExpression(parent) &&
        ts.isPropertyAccessExpression(parent.expression) &&
        ["startsWith", "includes", "endsWith"].includes(parent.expression.name.text)
      if (
        !suffix &&
        !comparison &&
        (ui || local || value.startsWith("/api/") || value.startsWith(origin + "/"))
      ) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        add(file + ":" + line, value, file.startsWith(extension) ? "GET" : fetchMethod(node))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  if (!/^app\/(?:.*\/)?(?:route|page)\.[jt]sx?$/.test(file)) return
  const parts = file
    .split("/")
    .slice(1, -1)
    .filter((p) => !p.startsWith("(") && !p.startsWith("@"))
  const path = "/" + parts.join("/")
  const methods = new Set<string>()
  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const item of statement.exportClause.elements) methods.add(item.name.text)
    }
    if (
      !ts.canHaveModifiers(statement) ||
      !ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue
    if (ts.isFunctionDeclaration(statement) && statement.name) methods.add(statement.name.text)
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations)
        methods.add(decl.name.getText(source))
    }
  }
  for (const name of methods)
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(name)) methods.delete(name)
  if (methods.has("GET")) methods.add("HEAD")
  const retired = path.startsWith("/api/") && statuses.length > 0 && statuses.every(Boolean)
  if (endpoints.has(path)) throw new Error("Rota declarada duas vezes: " + path)
  endpoints.set(path, { file, methods, retired })
}

it("distingue parâmetros simples, listas e caminhos opcionais", () => {
  expect(matches("/produto/[slug]", "/produto/item")).toBe(true)
  expect(matches("/produto/[slug]", "/produto")).toBe(false)
  expect(matches("/produto/[slug]", "/produto/item/extra")).toBe(false)
  expect(matches("/a/[...slug]", "/a")).toBe(false)
  expect(matches("/a/[...slug]", "/a/x/y")).toBe(true)
  expect(matches("/sign-in/[[...path]]", "/sign-in")).toBe(true)
  expect(matches("/sign-in/[[...path]]", "/sign-in/confirmar/email")).toBe(true)
  expect(matches("/admin", "/administrativo")).toBe(false)
})

it("confere a navegação, os links internos e as chamadas de API do app e da extensão", () => {
  endpoints.clear()
  links.length = 0
  active.clear()
  // Follow imports from app routes, so a legacy screen outside the bundle does not create a false alarm.
  for (const file of files)
    if (
      /^app\/(?:.*\/)?(?:layout|template|default|not-found|error|loading|page|route|manifest)\.[jt]sx?$/.test(
        file,
      ) ||
      file.startsWith(extension) ||
      (file.startsWith("convex/") && file !== "convex/http.ts")
    )
      active.add(file)
  for (const file of active) inspect(file)
  for (const [name, path] of Object.entries(routes)) add("routes." + name, path, "GET")
  const assets = new Set(
    readdirSync("public", { recursive: true, encoding: "utf8" }).map(
      (f) => "/" + f.replaceAll("\\", "/"),
    ),
  )
  if (files.has("app/manifest.ts")) assets.add("/manifest.webmanifest")
  const failures: string[] = []
  const patterns = [...endpoints.keys()]
  const used = new Set<string>()
  for (const route of endpoints.values()) {
    if (route.file.startsWith("app/api/") && !route.methods.size)
      failures.push(route.file + " (sem método HTTP)")
  }
  for (const { source, path, method } of links) {
    if (assets.has(path)) continue
    const pattern = endpoints.has(path) ? path : patterns.find((p) => matches(p, path))
    const route = pattern && endpoints.get(pattern)
    if (!route) failures.push(source + " → " + path + " (sem rota)")
    else if (route.retired) failures.push(source + " → " + path + " (410)")
    else if (method && path.startsWith("/api/") && !route.methods.has(method))
      failures.push(source + " → " + method + " " + path + " (método ausente)")
    else used.add(route.file)
  }
  const api = patterns.filter((path) => path.startsWith("/api/"))
  const hunter = links.filter((link) => link.source.startsWith(extension))
  if (process.env.BRANCH_ROUTE_REPORT === "1")
    console.info({
      pages: patterns.length - api.length,
      apis: api.length,
      retired: [...endpoints.values()].filter((r) => r.retired).length,
      dynamic: patterns.filter((p) => p.includes("[")).length,
      links: links.length,
      used: used.size,
      files: active.size,
      apiRefs: links.filter((l) => l.path.startsWith("/api/")).length,
      methodsChecked: links.filter((l) => l.path.startsWith("/api/") && !!l.method).length,
      dynamicRefs: patterns.filter(
        (pattern) => pattern.includes("[") && links.some((l) => matches(pattern, l.path)),
      ),
      hunter: hunter.map((h) => h.path),
      failures,
    })
  expect(api.length).toBeGreaterThan(0)
  expect(hunter.some((h) => h.path.startsWith("/api/"))).toBe(true)
  expect(hunter.some((h) => !h.path.startsWith("/api/"))).toBe(true)
  expect(failures).toEqual([])
})
