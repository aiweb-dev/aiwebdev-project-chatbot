import { Hono } from "hono";
import type { AppEnv } from "./types";
import { registerMiddleware } from "./middleware";
import chatRoutes from "./routes/chat";
import modelsRoutes from "./routes/models";

const app = new Hono<AppEnv>();

registerMiddleware(app);

app.route("/api", chatRoutes);
app.route("/api", modelsRoutes);

export default app;
