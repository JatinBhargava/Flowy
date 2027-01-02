import { BellRing, Eraser, LogOut, Send, UserRound, Wallet } from "lucide-react";
import { KungfuMark } from "@/components/kungfu-mark";
import { Popover } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";

import { PublicHome } from "@/components/public-home";
import { access, session, signIn, signOut, takeRedirect } from "@/lib/auth";
import { tt } from "@/lib/i18n";
import { botName, myLink, newCode, unlink, type TelegramLink } from "@/lib/telegram";
import { cleanupView } from "@/lib/orders";

type State = "checking" | "open" | "signin" | "denied" | "ok";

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

export function GoogleButton({ className = "", pick }: { className?: string; pick?: boolean }) {
  return (
    <button
      onClick={() => signIn(pick)}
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
      {pick ? tt("Use another account") : tt("Sign in with Google")}
    </button>
  );
}

/**
 * On the website, once supabase/auth.sql is applied: a signed-out visitor sees the public home page at "/" and a
 * "sign in to see this" card on every other page; an invited Google account sees the whole site (an account icon
 * bottom-left: their email, My portfolio, Sign out), any other is told it is not on the list. Running on your own computer never asks.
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
  if (state === "signin" || state === "denied") {
    const denied = state === "denied";
    if (pathname === "/" && !denied) return <PublicHome />;
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--paper)] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-7 text-center shadow-[0_8px_30px_-12px_rgba(0,0,0,0.18)]">
          <div className="mb-4 flex justify-center">
            <Logo />
          </div>
          <h1 className="font-heading text-xl font-bold">
            {denied ? tt("This account has no access") : tt("Sign in to see this")}
          </h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">
            {denied
              ? tt("{0} is not on the invite list, so nothing is shown. Ask the owner to add it, or use another account.", { 0: session()?.email ?? tt("This account") })
              : tt("The strategies, live boards and your own paper portfolio are for invited accounts. Use the Google account you were invited with.")}
          </p>
          <GoogleButton className="w-full" pick={denied} />
          {denied ? (
            <button type="button" onClick={() => void signOut()} className="mt-3 min-h-10 text-xs text-muted-foreground underline underline-offset-2">
              {tt("Sign out")}
            </button>
          ) : (
            <a
              href="/"
              className="mt-4 block text-xs text-muted-foreground underline underline-offset-2"
            >
              {tt("Back to the home page")}
            </a>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      {children}
      <AccountButton />
    </>
  );
}

/** The account in the bottom-left corner (user, 21 Dec 2026): only an icon; a tap opens the email, My portfolio and
 *  Sign out. (Mr. Green's window is in the bottom-right corner.) */
function AccountButton() {
  const [open, setOpen] = useState(false);
  const email = session()?.email ?? "";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={tt("Account")}
        title={email}
        className="fixed bottom-3 left-3 z-40 grid size-10 place-items-center rounded-full border border-border bg-card/95 text-foreground shadow-md backdrop-blur hover:bg-accent sm:bottom-5 sm:left-5"
      >
        <UserRound className="size-5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          className="z-50 w-64 rounded-xl border border-border bg-card p-1.5 text-sm shadow-xl"
        >
          <p className="px-2.5 pt-1.5 pb-2 text-xs text-muted-foreground">
            {tt("Signed in as")}
            <span className="block truncate font-medium text-foreground">{email}</span>
          </p>
          <Link
            to="/me"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-muted"
          >
            <Wallet className="size-4" />
            {tt("My portfolio")}
          </Link>
          {open && <TelegramItem />}
          {open && <CleanupItem onGo={() => setOpen(false)} />}
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-loss hover:bg-muted"
          >
            <LogOut className="size-4" />
            {tt("Sign out")}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The owner's pages (Dr. Kungfu Panda, the clean-up and event log): shown only once the order service says this account
 *  is the owner. */
function CleanupItem({ onGo }: { onGo: () => void }) {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    let alive = true;
    cleanupView(true)
      .then((r) => alive && setOwner(!!r.ok))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!owner) return null;
  return (
    <>
      <Link to="/agent" onClick={onGo} className="flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-muted">
        <KungfuMark size={20} />
        {tt("Dr. Kungfu Panda")}
      </Link>
      <Link to="/cleanup" onClick={onGo} className="flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-muted">
        <Eraser className="size-4" />
        {tt("Clean-up and event log")}
      </Link>
    </>
  );
}

/** Mr. Green's alerts on Telegram: Connect (a one-time code, then the bot in Telegram), or connected · Stop. */
function TelegramItem() {
  const [bot, setBot] = useState<string | null | undefined>(undefined);
  const [link, setLink] = useState<TelegramLink | null | undefined>(undefined);
  const [busy, setBusy] = useState<"wait" | "error" | null>(null);
  useEffect(() => {
    void botName().then(setBot);
    void myLink()
      .then(setLink)
      .catch(() => setLink(null));
  }, []);
  // after Connect: look for the link every 3 s for 2 minutes (the bot links the chat when Telegram opens it)
  useEffect(() => {
    if (busy !== "wait") return;
    let n = 0;
    const t = window.setInterval(() => {
      n += 1;
      void myLink().then((l) => {
        if (l) {
          setLink(l);
          setBusy(null);
        }
      });
      if (n >= 40) setBusy(null);
    }, 3000);
    return () => window.clearInterval(t);
  }, [busy]);
  if (!bot || link === undefined) return null;
  const connect = async () => {
    const w = window.open("about:blank", "_blank");            // opened on the tap itself, so it isn't blocked
    try {
      const code = await newCode();
      const url = `https://t.me/${bot}?start=${code}`;
      if (w) w.location.href = url;
      else window.location.href = url;
      setBusy("wait");
    } catch {
      w?.close();
      setBusy("error");
    }
  };
  if (link)
    return (
      <div className="flex items-center gap-2 rounded-lg px-2.5 py-2">
        <BellRing className="size-4 text-gain" />
        <span className="min-w-0 flex-1 truncate text-xs">
          {tt("Telegram alerts on")}
          {link.name && <span className="block truncate text-muted-foreground">{link.name}</span>}
        </span>
        <button
          type="button"
          onClick={() => void unlink().then(() => setLink(null))}
          className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {tt("Stop")}
        </button>
      </div>
    );
  return (
    <button
      type="button"
      onClick={() => void connect()}
      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-muted"
    >
      <Send className="size-4" />
      <span className="flex-1">
        {tt("Connect Telegram")}
        <span className="block text-[0.7rem] text-muted-foreground">
          {busy === "wait"
            ? tt("Tap Start in Telegram, then come back")
            : busy === "error"
              ? tt("Couldn't start: try again")
              : tt("Mr. Green's top-5 alerts on your phone")}
        </span>
      </span>
    </button>
  );
}
