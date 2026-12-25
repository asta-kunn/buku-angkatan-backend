import { randomUUID } from "node:crypto";
import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";
import type { ServerConfig } from "../config";
import { clientIp } from "./client-ip";

export type AppBindings = { Bindings: HttpBindings };
export type AppContext = Context<AppBindings>;

/** Asal sebuah permintaan, untuk audit log. */
export type RequestInfo = { id: string; ip: string; userAgent: string | null };

export function visitorIp(config: ServerConfig, c: AppContext): string {
  const header = config.clientIpHeader ? c.req.raw.headers.get(config.clientIpHeader) : null;
  return clientIp(header, c.env.incoming.socket.remoteAddress);
}

export const requestInfo = (config: ServerConfig, c: AppContext): RequestInfo => ({
  id: randomUUID(),
  ip: visitorIp(config, c),
  userAgent: c.req.header("User-Agent") ?? null,
});
