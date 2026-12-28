import { cronJobs } from "convex/server"

import { internal } from "./_generated/api"

const crons = cronJobs()

crons.interval(
  "store reservations release",
  { minutes: 5 },
  internal.storeReservations.releaseExpired,
  {},
)

crons.interval("Reconciliar pedidos e Full", { minutes: 15 }, internal.fullSync.tick, {})
crons.interval("Remove unbound uploads", { hours: 6 }, internal.ops.cleanup, {})
crons.interval(
  "Registrar assinaturas nas faturas",
  { hours: 1 },
  internal.cards.scheduleSubscriptions,
  {},
)
crons.interval(
  "Reconciliar pagamentos dos planos Branch",
  { hours: 6 },
  internal.billingGateway.reconcile,
  { cursor: null },
)
export default crons
