import { ConfigError, readConfig } from "./config";
import { startServer } from "./start";

/** Titik masuk server Node: baca pengaturan, mulai, dan berhenti rapi saat diminta. */
async function main() {
  const config = readConfig(process.env);
  const server = await startServer(config);
  console.log(`Server siap di ${config.host}:${server.port} untuk ${config.siteOrigin}`);

  const stop = (signal: string) => {
    console.log(`${signal} diterima, server berhenti.`);
    void server.stop().then(() => process.exit(0));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
});
