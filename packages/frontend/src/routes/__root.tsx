import { Outlet, createRootRoute, useLocation } from "@tanstack/react-router";
import { UserButton, useAuth } from "@clerk/react";
import { useEffect } from "react";
import { signInUrl } from "@/lib/auth";

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  const { pathname } = useLocation();
  const { isLoaded, isSignedIn } = useAuth();
  const onSignIn = pathname === "/sign-in";

  // Signed-out visitors go to sign-in and come back to the page they asked for.
  useEffect(() => {
    if (isLoaded && !isSignedIn && !onSignIn) {
      window.location.assign(signInUrl());
    }
  }, [isLoaded, isSignedIn, onSignIn]);

  if (onSignIn) return <Outlet />;
  if (!isLoaded || !isSignedIn) return null;

  return (
    <div className="h-screen flex flex-col">
      <header className="flex items-center border-b px-4 py-3">
        <span className="text-lg font-semibold">Chatbot</span>
        <div className="ml-auto">
          <UserButton />
        </div>
      </header>
      <Outlet />
    </div>
  );
}
