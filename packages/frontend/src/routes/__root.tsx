import { Outlet, createRootRoute, useLocation } from "@tanstack/react-router";
import { UserButton, useAuth } from "@clerk/react";
import { useEffect } from "react";
import { ConnectionsMenu } from "@/components/connections-menu";
import { signInUrl } from "@/lib/auth";
import { ChatTitleProvider, useChatTitle } from "@/lib/chat-title";

export const Route = createRootRoute({
  component: RootLayout,
});

function Header() {
  const { title } = useChatTitle();
  return (
    <header className="flex items-baseline gap-2 border-b px-4 py-3 min-w-0">
      <span className="text-lg font-semibold shrink-0">Team Assistant</span>
      {title && (
        <span className="truncate text-sm text-muted-foreground" title={title}>
          · {title}
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ConnectionsMenu />
        <UserButton />
      </div>
    </header>
  );
}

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
    <ChatTitleProvider>
      <div className="h-screen flex flex-col">
        <Header />
        <Outlet />
      </div>
    </ChatTitleProvider>
  );
}
