import { getDb } from "@twiggy/core";
import { handleMcpRequest } from "@twiggy/mcp";

export const maxDuration = 60;
const handler = async (req: Request) => handleMcpRequest(req, await getDb());
export { handler as GET, handler as POST, handler as DELETE, handler as OPTIONS };
