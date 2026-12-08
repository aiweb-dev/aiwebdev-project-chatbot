import { Hono } from "hono";
import type { AppEnv } from "./types";
import chatRoutes from "./routes/chat";
import modelsRoutes from "./routes/models";
import { requireUser } from "./auth/clerk";

const app = new Hono<AppEnv>();

// Clerk sign-in is enforced here: no session or API key, no access.
app.use("/api/*", requireUser());

app.route("/api", chatRoutes);
app.route("/api", modelsRoutes);

export default app;
