"use client";

import { useState, useEffect, useRef, useId, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getQuickexApiBase } from "@/lib/api";
import { useProfileSearch, PublicProfile } from "@/hooks/useDiscoveryProfiles";

export interface SearchResult {
  username: string;
  displayName: string | null;
  bio: string | null;
}

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; results: SearchResult[] }
  | { status: "error"; message: string };

const DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;
const MAX_RESULTS = 5;

const SEARCH_UNAVAILABLE = "Search is unavailable right now. Try again in a moment.";

function toResult(raw: unknown): SearchResult | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.username !== "string" || item.username.length === 0) return null;
  return {
    username: item.username,
    displayName: typeof item.displayName === "string" ? item.displayName : null,
    bio: typeof item.bio === "string" ? item.bio : null,
  };
}

/**
 * Live username search. Requests are debounced, and each keystroke aborts the
 * superseded request so only the latest query's results are ever rendered.
 */
export function SearchBar() {
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [state, setState] = useState<SearchState>({ status: "idle" });
  const [activeIndex, setActiveIndex] = useState(-1);
  const [retryNonce, setRetryNonce] = useState(0);
  const router = useRouter();
  const { isLoading, results, error } = useProfileSearch(query);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const trimmed = query.trim();
  const showPanel = isOpen && trimmed.length > 0;
  const results = state.status === "ready" ? state.results : [];

  useEffect(() => {
    // Click outside to close
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    setActiveIndex(-1);

    if (trimmed.length < MIN_QUERY_LENGTH) {
      setState({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    setState({ status: "loading" });

    const timer = setTimeout(async () => {
      try {
        const url = new URL(`${getQuickexApiBase()}/username/search`);
        url.searchParams.set("query", trimmed);
        const res = await fetch(url.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Search failed: HTTP ${res.status}`);
        }
        const data = (await res.json()) as { profiles?: unknown[]; results?: unknown[] };
        const list = data.profiles ?? data.results ?? [];
        const parsed = list
          .map(toResult)
          .filter((r): r is SearchResult => r !== null)
          .slice(0, MAX_RESULTS);
        if (!controller.signal.aborted) {
          setState({ status: "ready", results: parsed });
        }
      } catch {
        if (controller.signal.aborted) return;
        // Never show placeholder profiles: report the failure honestly.
        setState({ status: "error", message: SEARCH_UNAVAILABLE });
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, retryNonce]);

  const close = useCallback(() => {
    setIsOpen(false);
    setActiveIndex(-1);
  }, []);

  const optionId = (index: number) => `${listboxId}-option-${index}`;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (showPanel) {
        e.preventDefault();
        close();
      }
      return;
    }
    if (!showPanel || results.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      const target = results[activeIndex];
      if (target) {
        close();
        router.push(`/${encodeURIComponent(target.username)}`);
      }
    }
  };

  let announcement = "";
  if (showPanel) {
    if (state.status === "loading") announcement = "Searching";
    else if (state.status === "error") announcement = SEARCH_UNAVAILABLE;
    else if (state.status === "ready")
      announcement = results.length === 0
        ? `No results for ${trimmed}`
        : `${results.length} result${results.length === 1 ? "" : "s"}`;
  }

  return (
    <div className="relative w-full" ref={dropdownRef}>
      <div className="relative flex items-center">
        <svg className="absolute left-3 w-4 h-4 text-subtle" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="text"
          role="combobox"
          aria-label="Search creators by username"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={listboxId}
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          placeholder="Search global profiles..."
          className="w-full bg-card/50 border border-border-strong rounded-full pl-10 pr-10 py-2 text-sm text-foreground placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/50 transition-all font-medium"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => {
            if (trimmed) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            className="absolute right-3 text-subtle hover:text-foreground transition"
            onClick={() => {
              setQuery("");
              close();
            }}
            title="Clear"
            aria-label="Clear search"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Polite live region so screen readers hear result changes */}
      <div className="sr-only" aria-live="polite" role="status">
        {announcement}
      </div>

      {showPanel && (
        <div className="absolute top-full lg:left-0 -left-10 lg:w-full w-[120%] mt-2 bg-card border border-border-strong rounded-2xl shadow-2xl overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200">
          {state.status === "loading" || state.status === "idle" ? (
            <div className="p-2 space-y-1" aria-hidden="true">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="flex items-center gap-3 p-2 animate-pulse rounded-xl bg-card/[0.02]">
                  <div className="w-10 h-10 rounded-full bg-surface-strong"></div>
                  <div className="flex-1 space-y-2">
                    <div className="h-3 bg-surface-strong rounded w-1/3"></div>
                    <div className="h-2 bg-surface-strong rounded w-1/2"></div>
                  </div>
                </div>
              ))}
            </div>
          ) : state.status === "error" ? (
            <div role="alert" className="p-6 text-center text-sm text-red-400 flex flex-col items-center gap-3">
              <p>{state.message}</p>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="px-3 py-1.5 bg-red-500/20 hover:bg-red-500/30 text-red-300 rounded-xl text-xs font-bold transition"
              >
                Retry
              </button>
            </div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-warning">{error}</div>
          ) : results.length > 0 ? (
            <div className="flex flex-col py-2">
              <div className="px-4 py-2 text-xs font-semibold text-subtle uppercase tracking-wider mb-1" aria-hidden="true">
                Profiles
              </div>
              <ul id={listboxId} role="listbox" aria-label="Matching profiles">
                {results.map((user, index) => {
                  const active = index === activeIndex;
                  const label = user.displayName || user.username;
                  return (
                    <li
                      key={user.username}
                      id={optionId(index)}
                      role="option"
                      aria-selected={active}
                    >
                      <Link
                        href={`/${encodeURIComponent(user.username)}`}
                        tabIndex={-1}
                        className={`flex items-center gap-4 px-4 py-2 transition group ${active ? "bg-surface" : "hover:bg-surface"}`}
                        onClick={close}
                        onMouseEnter={() => setActiveIndex(index)}
                      >
                        <div className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shadow-inner bg-indigo-500 text-white" aria-hidden="true">
                          {label.charAt(0).toUpperCase()}
                        </div>
                        <div className="flex-1 flex flex-col items-start overflow-hidden">
                          <span className="text-sm font-semibold text-foreground group-hover:text-indigo-400 transition-colors truncate">{label}</span>
                          <span className="text-xs text-subtle truncate">@{user.username}</span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {results.map((user: PublicProfile) => (
                <Link 
                  key={user.id} 
                  href={`/profile/${user.username}`} 
                  className="flex items-center gap-4 px-4 py-2 hover:bg-surface transition group"
                  onClick={() => setIsOpen(false)}
                >
                  <div className="w-10 h-10 rounded-full bg-indigo-500/15 flex items-center justify-center font-bold text-sm shadow-inner text-indigo-300">
                    {user.username.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 flex flex-col items-start overflow-hidden">
                    <span className="text-sm font-semibold text-foreground group-hover:text-indigo-400 transition-colors truncate">@{user.username}</span>
                    <span className="text-xs text-subtle truncate">@{user.username}</span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="p-8 text-center text-sm text-subtle flex flex-col items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-surface flex items-center justify-center text-2xl" aria-hidden="true">
                🔍
              </div>
              <p>No results found for &quot;{trimmed}&quot;</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
