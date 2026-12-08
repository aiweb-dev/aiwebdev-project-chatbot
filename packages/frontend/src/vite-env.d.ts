/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Clerk publishable key (the dev instance locally, the production instance when built for deploy) */
  readonly VITE_CLERK_PUBLISHABLE_KEY: string;
}
