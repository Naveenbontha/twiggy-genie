"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { ProfileFields, readProfile } from "./profile-fields";

export function Auth({ cities }: { cities: string[] }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const credentials = { email: form.get("email"), password: form.get("password") };
    setBusy(true); setError("");
    try {
      await api(`/api/auth/${mode}`, "POST", mode === "login" ? credentials : { ...credentials, ...readProfile(form) });
      location.reload();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-5xl content-center gap-10 px-5 py-10 lg:grid-cols-2 lg:items-center">
      <div>
        <p className="font-display text-xl font-bold text-leaf">Twiggy Genie</p>
        <h1 className="mt-3 max-w-md font-display text-4xl font-bold leading-tight text-balance sm:text-5xl">Say what you feel like eating.</h1>
        <p className="mt-4 max-w-md text-lg text-soft">Genie finds it, checks it against your diet and allergens, and orders only after you say yes.</p>
      </div>
      <form onSubmit={submit} className="grid gap-4 rounded-2xl border border-line bg-panel p-5 sm:p-7">
        <h2 className="font-display text-2xl font-bold">{mode === "login" ? "Log in" : "Create your account"}</h2>
        <label className="grid gap-1 text-sm font-medium">Email<input name="email" type="email" className="field" autoComplete="email" required /></label>
        <label className="grid gap-1 text-sm font-medium">Password<input name="password" type="password" className="field" minLength={mode === "signup" ? 8 : undefined} autoComplete={mode === "login" ? "current-password" : "new-password"} required /></label>
        {mode === "signup" && <ProfileFields cities={cities} />}
        {error && <p role="alert" className="text-sm font-medium whitespace-pre-line text-chili">{error}</p>}
        <button className="btn-main" disabled={busy}>{mode === "login" ? "Log in" : "Create account"}</button>
        <button type="button" className="min-h-10 text-sm text-soft underline underline-offset-4" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setError(""); }}>
          {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
        </button>
      </form>
    </main>
  );
}
