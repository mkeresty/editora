import { createRoomServer } from "./rooms";

const server = createRoomServer({
  appUrl: process.env.APP_URL ?? "",
  secret: process.env.COLLAB_API_SECRET ?? "",
  port: Number(process.env.PORT ?? 1999),
});

void server.listen();
