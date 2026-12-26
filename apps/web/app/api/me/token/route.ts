import { issueToken } from "@twiggy/core";
import { userRoute } from "@/lib/http";

/** A personal bearer token for connecting Claude Desktop, Cursor and other MCP clients. */
export const POST = userRoute(async (_req, { db, user }) => ({ token: await issueToken(db, user.id, "mcp") }));
