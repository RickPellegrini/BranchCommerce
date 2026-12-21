import { AuthShell } from "@/components/workspace/auth-shell"
import { Suspense } from "react"

import { ClerkSignIn } from "@/components/auth/clerk-sign-in"

export default function SignInPage() {
  return (
    <AuthShell>
      <Suspense fallback={null}>
        <ClerkSignIn />
      </Suspense>
    </AuthShell>
  )
}
