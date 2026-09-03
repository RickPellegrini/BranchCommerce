import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Dynamic ML thumbnails and extension contexts use plain <img>; Next/Image needs stable domains.
      "@next/next/no-img-element": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "coverage-jest/**",
    "mobile/android/**",
    "mobile/ios/**",
    "mobile/node_modules/**",
    ".tools/**",
    "next-env.d.ts",
    // Convex codegen — `/* eslint-disable */` no topo dispara "unused directive" com --max-warnings 0
    "convex/_generated/**",
  ]),
])

export default eslintConfig
