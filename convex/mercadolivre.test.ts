/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")

const key = "test-integration-key"
beforeEach(() => vi.stubEnv("STORE_SERVER_KEY", key))
afterEach(() => vi.unstubAllEnvs())
async function setup() {
  const t = convexTest(schema, modules).withIdentity({
    subject: "app-user-1",
    issuer: "https://test.example",
  })
  await t.mutation(api.organizations.createOwned, { name: "Test organization" })
  return t
}

const connectionArgs = {
  serverKey: key,
  appUserId: "app-user-1",
  mlUserId: "ml-user-1",
  accessToken: "access-token",
  refreshToken: "refresh-token",
  expiresIn: 21600,
  expiresAt: Date.now() + 21600 * 1000,
}

describe("mercadolivre", () => {
  // ── upsertConnection ──────────────────────────────────────────────

  describe("upsertConnection", () => {
    it("inserts a new connection", async () => {
      const t = await setup()
      const id = await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      expect(id).toBeTruthy()
    })

    it("updates existing connection for same appUserId", async () => {
      const t = await setup()
      const id1 = await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const id2 = await t.mutation(api.mercadolivre.upsertConnection, {
        ...connectionArgs,
        accessToken: "new-token",
        refreshToken: "new-refresh",
      })
      expect(id2).toBe(id1)
      const conn = await t.query(api.mercadolivre.getConnectionByAppUser, {
        appUserId: "app-user-1",
        serverKey: key,
      })
      expect(conn!.accessToken).toBe("new-token")
    })
  })

  // ── getConnectionByAppUser ────────────────────────────────────────

  describe("getConnectionByAppUser", () => {
    it("returns connection for existing app user", async () => {
      const t = await setup()
      await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const conn = await t.query(api.mercadolivre.getConnectionByAppUser, {
        appUserId: "app-user-1",
        serverKey: key,
      })
      expect(conn).toBeTruthy()
      expect(conn!.mlUserId).toBe("ml-user-1")
    })

    it("returns null for non-existing user", async () => {
      const t = await setup()
      const conn = await t.query(api.mercadolivre.getConnectionByAppUser, {
        appUserId: "non-existent",
        serverKey: key,
      })
      expect(conn).toBeNull()
    })
  })

  // ── getConnectionByMlUser ─────────────────────────────────────────

  describe("getConnectionByMlUser", () => {
    it("returns connection for existing ML user", async () => {
      const t = await setup()
      await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const conn = await t.query(api.mercadolivre.getConnectionByMlUser, {
        mlUserId: "ml-user-1",
        serverKey: key,
      })
      expect(conn).toBeTruthy()
      expect(conn!.appUserId).toBe("https://test.example|app-user-1")
    })

    it("returns null for non-existing ML user", async () => {
      const t = await setup()
      const conn = await t.query(api.mercadolivre.getConnectionByMlUser, {
        mlUserId: "unknown",
        serverKey: key,
      })
      expect(conn).toBeNull()
    })
  })

  // ── getAnyConnection ──────────────────────────────────────────────

  describe("getAnyConnection", () => {
    it("returns the active organization connection", async () => {
      const t = await setup()
      await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const conn = await t.query(api.mercadolivre.getAnyConnection, { serverKey: key })
      expect(conn).toBeTruthy()
    })

    it("returns null when no connections", async () => {
      const t = await setup()
      const conn = await t.query(api.mercadolivre.getAnyConnection, { serverKey: key })
      expect(conn).toBeNull()
    })
  })

  // ── updateTokens ──────────────────────────────────────────────────

  describe("updateTokens", () => {
    it("updates tokens for existing connection", async () => {
      const t = await setup()
      const accountId = await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const current = await t.query(api.mercadolivre.getAnyConnection, { serverKey: key })
      const guard = {
        accountId,
        organizationId: current!.organizationId,
        serverKey: key,
        mlUserId: current!.mlUserId,
        updatedAt: current!.updatedAt,
        refreshId: "refresh",
      }
      expect(await t.mutation(api.mercadolivre.beginTokenRefresh, guard)).toEqual({
        status: "acquired",
      })
      await t.mutation(api.mercadolivre.updateTokens, {
        ...guard,
        accessToken: "refreshed-access",
        refreshToken: "refreshed-refresh",
        expiresIn: 21600,
        expiresAt: Date.now() + 21600 * 1000,
      })
      const conn = await t.query(api.mercadolivre.getConnectionByAppUser, {
        appUserId: "app-user-1",
        serverKey: key,
      })
      expect(conn!.accessToken).toBe("refreshed-access")
      expect(conn!.refreshToken).toBe("refreshed-refresh")
    })

    it("throws when no connection exists", async () => {
      const t = await setup()
      const accountId = await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const organizationId = (await t.query(api.mercadolivre.getAnyConnection, { serverKey: key }))!
        .organizationId
      await t.mutation(api.mercadolivre.disconnectConnection, { organizationId })
      await expect(
        t.mutation(api.mercadolivre.updateTokens, {
          serverKey: key,
          accountId,
          organizationId,
          mlUserId: connectionArgs.mlUserId,
          updatedAt: 0,
          refreshId: "refresh",
          accessToken: "tok",
          refreshToken: "ref",
          expiresIn: 100,
          expiresAt: Date.now() + 100000,
        }),
      ).rejects.toThrow("nao conectada")
    })
  })

  // ── disconnectConnection ──────────────────────────────────────────

  describe("disconnectConnection", () => {
    it("removes existing connection", async () => {
      const t = await setup()
      await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
      const result = await t.mutation(api.mercadolivre.disconnectConnection, {
        appUserId: "app-user-1",
      })
      expect(result.removed).toBe(true)
      const conn = await t.query(api.mercadolivre.getConnectionByAppUser, {
        appUserId: "app-user-1",
        serverKey: key,
      })
      expect(conn).toBeNull()
    })

    it("returns removed:false when no connection", async () => {
      const t = await setup()
      const result = await t.mutation(api.mercadolivre.disconnectConnection, {
        appUserId: "non-existent",
      })
      expect(result.removed).toBe(false)
    })
  })
})

it("serializa a renovação da Vercel e do worker e preserva a conta reconectada", async () => {
  const t = await setup()
  const accountId = await t.mutation(api.mercadolivre.upsertConnection, {
    ...connectionArgs,
    mlUserId: "42",
  })
  const latest = () => t.query(api.mercadolivre.getAnyConnection, { serverKey: key })
  const connection = (await latest())!
  const { organizationId, mlUserId, updatedAt } = connection
  const lease = Date.now() + 300000
  const id = await t.run((ctx) =>
    ctx.db.insert("fullConfig", {
      organizationId,
      sellerId: mlUserId,
      actor: "test",
      enabled: true,
      busyUntil: lease,
      updatedAt,
    }),
  )
  const guard = { accountId, updatedAt, mlUserId }
  const app = { ...guard, organizationId, serverKey: key, refreshId: "app" }
  const worker = { ...guard, id, lease, refreshId: "worker" }
  const tokens = { accessToken: "new-access", refreshToken: "new-refresh", expiresIn: 600 }
  await expect(
    t.mutation(api.mercadolivre.beginTokenRefresh, { ...app, serverKey: "bad" }),
  ).rejects.toThrow()
  expect(await t.mutation(api.mercadolivre.beginTokenRefresh, app)).toEqual({ status: "acquired" })
  expect(await t.mutation(internal.fullChanges.beginRefresh, worker)).toEqual({ status: "busy" })
  expect(
    await t.mutation(api.mercadolivre.updateTokens, { ...app, ...tokens, mlUserId: "43" }),
  ).toBe(false)
  expect(
    await t.mutation(api.mercadolivre.releaseTokenRefresh, { ...app, refreshId: "stale" }),
  ).toBe(false)
  expect(await t.mutation(api.mercadolivre.releaseTokenRefresh, app)).toBe(true)
  expect(await t.mutation(internal.fullChanges.beginRefresh, worker)).toEqual({
    status: "acquired",
  })
  expect(await t.mutation(api.mercadolivre.updateTokens, { ...app, ...tokens })).toBe(false)
  const claim = { ...guard, organizationId, refreshId: worker.refreshId, credentials: tokens }
  // Stock can be paused during OAuth, without losing the rotated credentials.
  await t.run((ctx) => ctx.db.patch(id, { enabled: false, busyUntil: undefined }))
  expect(await t.mutation(internal.fullChanges.refresh, claim)).toBe(true)
  expect(await t.mutation(api.mercadolivre.beginTokenRefresh, app)).toMatchObject({
    status: "updated",
    account: tokens,
  })
  const next = { ...app, updatedAt: (await latest())!.updatedAt }
  expect(next.updatedAt).toBeGreaterThan(updatedAt)
  expect(await t.mutation(api.mercadolivre.beginTokenRefresh, next)).toEqual({ status: "acquired" })
  await t.mutation(api.mercadolivre.upsertConnection, {
    ...connectionArgs,
    mlUserId: "42",
    accessToken: "renewed",
  })
  expect(await t.mutation(api.mercadolivre.updateTokens, { ...next, ...tokens })).toBe(false)
  expect((await latest())?.accessToken).toBe("renewed")
})
it("retoma uma tentativa vencida e rejeita o antigo dono e clientes sem trava", async () => {
  const t = await setup()
  const accountId = await t.mutation(api.mercadolivre.upsertConnection, connectionArgs)
  const { organizationId, mlUserId, updatedAt } = (await t.query(
    api.mercadolivre.getAnyConnection,
    { serverKey: key },
  ))!
  const guard = { accountId, organizationId, mlUserId, updatedAt, serverKey: key, refreshId: "old" }
  const tokens = { accessToken: "test", refreshToken: "test", expiresIn: 600 }
  await t.run((ctx) =>
    ctx.db.patch(accountId, { refreshLease: { id: "old", until: Date.now() - 1 } }),
  )
  expect(await t.mutation(api.mercadolivre.updateTokens, { ...guard, ...tokens })).toBe(false)
  expect(
    await t.mutation(api.mercadolivre.beginTokenRefresh, { ...guard, refreshId: "new" }),
  ).toEqual({ status: "acquired" })
  expect(await t.mutation(api.mercadolivre.updateTokens, { ...guard, ...tokens })).toBe(false)
  await expect(
    t.mutation(api.mercadolivre.updateTokens, {
      accountId,
      organizationId,
      serverKey: key,
      ...tokens,
    }),
  ).rejects.toThrow(/Atualize a página/)
})
