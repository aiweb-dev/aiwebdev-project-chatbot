import { Hono } from "hono";
import type { AppEnv } from "./types";
import { registerMiddleware } from "./middleware";
import chatRoutes from "./routes/chat";
import modelsRoutes from "./routes/models";
import connectionsRoutes from "./routes/connections";

const app = new Hono<AppEnv>();

registerMiddleware(app);

app.route("/api", chatRoutes);
app.route("/api", modelsRoutes);
app.route("/api", connectionsRoutes);

export default app;
