import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "@clerk/react";
import { safeRedirect } from "@/lib/auth";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>) => ({ redirect_url: safeRedirect(search.redirect_url) }),
  component: SignInPage,
});

function SignInPage() {
  const { redirect_url } = Route.useSearch();
  return (
    <div className="flex h-screen items-center justify-center">
      <SignIn routing="hash" forceRedirectUrl={redirect_url} signUpForceRedirectUrl={redirect_url} />
    </div>
  );
}
