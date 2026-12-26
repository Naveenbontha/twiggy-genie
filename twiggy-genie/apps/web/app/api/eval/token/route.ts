import { createEvalUser, evalTokenInput } from "@twiggy/core";
import { publicRoute, readBody } from "@/lib/http";

/** Contract endpoint: a fresh, isolated user with this profile, and its MCP bearer token. */
export const POST = publicRoute(async (req, { db }) => createEvalUser(db, await readBody(req, evalTokenInput)));
