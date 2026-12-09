import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { PublicHome } from "@/components/public-home";
import { access, session, signIn, signOut, takeRedirect } from "@/lib/auth";
import { tt } from "@/lib/i18n";

type State = "checking" | "open" | "signin" | "ok";

export function Logo({ size = 10 }: { size?: number }) {
  return (
    <span
      className="grid place-items-center rounded-xl bg-[linear-gradient(135deg,#0b0b0c_40%,#1f6b3a)] text-[#b6f5c8]"
      style={{ width: size * 4, height: size * 4 }}
    >
      <svg
        viewBox="0 0 16 16"
        style={{ width: size * 2, height: size * 2 }}
        aria-hidden
      >
        <path
          d="M2 11 L6 7 L9 9.5 L14 4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function GoogleButton({ className = "" }: { className?: string }) {
  return (
    <button
      onClick={signIn}
      className={`flex items-center justify-center gap-2.5 rounded-full border border-border bg-white px-4 py-2.5 text-sm font-semibold text-[#1f1f1f] shadow-sm hover:bg-[#f7f8fa] ${className}`}
    >
      <svg viewBox="0 0 48 48" className="size-4" aria-hidden>
        <path
          fill="#FFC107"
          d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
        />
        <path
          fill="#FF3D00"
          d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
        />
        <path
          fill="#4CAF50"
          d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"
        />
        <path
          fill="#1976D2"
          d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
        />
      </svg>
      {tt("Sign in with Google")}
    </button>
  );
}

/**
 * On the website, once supabase/auth.sql is applied: a signed-out visitor sees the public home page at "/" and a
 * "sign in to see this" card on every other page; any signed-in Google account sees the whole site (their email and a
 * Sign out button bottom-left). Running on your own computer never asks.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>("checking");
  const { pathname } = useLocation();
  useEffect(() => {
    takeRedirect();
    access().then(setState);
  }, []);

  if (state === "checking")
    return <div className="min-h-screen bg-[var(--paper)]" />;
  if (state === "open") return <>{children}</>;
  if (state === "signin") {
    if (pathname === "/") return <PublicHome />;
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--paper)] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-7 text-center shadow-[0_8px_30px_-12px_rgba(0,0,0,0.18)]">
          <div className="mb-4 flex justify-center">
            <Logo />
          </div>
          <h1 className="font-heading text-xl font-bold">
            {tt("Sign in to see this")}
          </h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">
            {tt(
              "The strategies, live boards and your own paper portfolio are for signed-in users. Any Google account works.",
            )}
          </p>
          <GoogleButton className="w-full" />
          <a
            href="/"
            className="mt-4 block text-xs text-muted-foreground underline underline-offset-2"
          >
            {tt("Back to the home page")}
          </a>
        </div>
      </div>
    );
  }
  return (
    <>
      {children}
      <div className="fixed bottom-3 left-3 z-40 flex items-center gap-2 rounded-full border border-border bg-card/95 py-1 pr-1 pl-3 text-[0.7rem] text-muted-foreground shadow-sm backdrop-blur">
        <span className="max-w-48 truncate">{session()?.email}</span>
        <Link
          to="/me"
          className="rounded-full bg-foreground px-2.5 py-1 font-medium text-background hover:opacity-90"
        >
          {tt("My portfolio")}
        </Link>
        <button
          onClick={signOut}
          className="rounded-full bg-muted px-2.5 py-1 font-medium text-foreground hover:bg-accent"
        >
          {tt("Sign out")}
        </button>
      </div>
    </>
  );
}
