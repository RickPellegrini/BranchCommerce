import { cronJobs } from "convex/server"

import { internal } from "./_generated/api"

const crons = cronJobs()

crons.interval(
  "store reservations release",
  { minutes: 5 },
  internal.storeReservations.releaseExpired,
  {},
)

export default crons
