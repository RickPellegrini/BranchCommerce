import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  outputFileTracingIncludes: { "/api/branch-hunter/download": ["./extensions/branch-hunter/**/*"] },
}

export default nextConfig
