import { collaborationSettings } from "../src/lib/deploy/preflight";
import { createRoomServer } from "./rooms";

const server = createRoomServer({
  ...collaborationSettings(process.env),
  port: Number(process.env.PORT ?? 1999),
});

void server.listen();
