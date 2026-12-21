import { AuthShell } from "@/components/workspace/auth-shell"
import { SignUp } from "@clerk/nextjs"

export default function SignUpPage() {
  return (
    <AuthShell>
      <SignUp
        routing="path"
        path="/sign-up"
        signInUrl="/sign-in"
        fallbackRedirectUrl="/dashboard"
      />
    </AuthShell>
  )
}
