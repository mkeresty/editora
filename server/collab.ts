import { collaborationSettings } from "../src/lib/deploy/preflight";
import { startGithubSync } from "./github-sync";
import { createRoomServer } from "./rooms";

const settings = collaborationSettings(process.env);
const server = createRoomServer({
  ...settings,
  port: Number(process.env.PORT ?? 1999),
});

void server.listen().then(() => {
  startGithubSync(settings);
});
