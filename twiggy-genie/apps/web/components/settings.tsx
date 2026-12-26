"use client";
import { useState } from "react";
import { api, type Profile } from "@/lib/client";
import { Dialog } from "./dialog";
import { ProfileFields, readProfile } from "./profile-fields";

export function ProfileDialog({ profile, cities, onSaved, onClose }: { profile: Profile; cities: string[]; onSaved: (p: Profile) => void; onClose: () => void }) {
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try { onSaved((await api<{ user: Profile }>("/api/me", "PATCH", readProfile(new FormData(e.currentTarget)))).user); }
    catch (err) { setError((err as Error).message); }
  }
  return (
    <Dialog title="Your profile" onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4">
        <ProfileFields cities={cities} value={profile} />
        {error && <p role="alert" className="text-sm font-medium text-chili">{error}</p>}
        <button className="btn-main">Save profile</button>
      </form>
    </Dialog>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [note, setNote] = useState("");
  const config = JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", `${location.origin}/mcp`, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } } }, null, 2);
  return (
    <Dialog title="Order from another assistant" onClose={onClose}>
      <p className="text-soft">Twiggy works in Claude Desktop, Cursor and other MCP apps. Create a personal token, then add this server to the app.</p>
      {!token
        ? <button className="btn-main mt-4" onClick={() => api<{ token: string }>("/api/me/token", "POST").then((r) => setToken(r.token), (e) => setNote(e.message))}>Create token</button>
        : <>
          <p className="mt-4 text-sm">Claude Desktop configuration. The token acts as you for 90 days and is shown only now.</p>
          <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-line bg-page p-3 text-xs">{config}</pre>
          <button className="btn-main mt-3" onClick={() => navigator.clipboard.writeText(config).then(() => setNote("Copied."), () => setNote("Copy failed. Select the text instead."))}>Copy configuration</button>
        </>}
      <p role="status" className="mt-3 text-sm text-soft">{note}</p>
    </Dialog>
  );
}
