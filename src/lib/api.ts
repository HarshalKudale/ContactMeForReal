import { useQuery, useMutation, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import type {
  Analytics, ApiKey, DestinationAddress, InstanceInfo, Mapping, MappingWithStats, MessageRecord, SendingDomain, SessionInfo,
} from "@shared/types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public field?: string, public data?: any) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/admin${path}`, {
    method: init.method ?? "GET",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  let data: any = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || data?.ok === false) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.field, data);
  }
  return data as T;
}

const q = <T,>(key: unknown[], path: string, opts?: Partial<UseQueryOptions<T>>) =>
  useQuery<T>({ queryKey: key, queryFn: () => api<T>(path), ...opts });

export const useSession = () =>
  useQuery<SessionInfo>({ queryKey: ["session"], queryFn: () => api<SessionInfo>("/session"), retry: false, staleTime: 30_000 });

export const useInstance = () => q<{ instance: InstanceInfo; version: string }>(["instance"], "/instance");
export const useMappings = () => q<{ mappings: MappingWithStats[] }>(["mappings"], "/mappings");
export const useMapping = (id: string) => q<{ mapping: Mapping; keys: ApiKey[] }>(["mapping", id], `/mappings/${id}`);

export const useAnalytics = (range: string, mapping?: string) =>
  q<{ analytics: Analytics }>(["analytics", range, mapping ?? "all"], `/analytics?range=${range}${mapping ? `&mapping=${mapping}` : ""}`, {
    refetchInterval: 30_000,
  });

export interface MessageFilters { mapping?: string; status?: string; search?: string }
export function useMessages(f: MessageFilters, before?: number) {
  const p = new URLSearchParams({ limit: "25" });
  if (f.mapping) p.set("mapping", f.mapping);
  if (f.status) p.set("status", f.status);
  if (f.search) p.set("search", f.search);
  if (before) p.set("before", String(before));
  return q<{ messages: MessageRecord[]; next_before: number | null }>(["messages", f, before], `/messages?${p}`, { placeholderData: (prev) => prev });
}

export const useDestinations = () =>
  q<{ configured: boolean; addresses: DestinationAddress[] }>(["destinations"], "/cloudflare/destinations", { retry: false });
export const useDomains = () =>
  q<{ configured: boolean; domains: SendingDomain[]; zones: string[] }>(["domains"], "/cloudflare/domains", { retry: false });

/** Mutation helper that invalidates query keys on success. */
export function useApiMutation<TIn, TOut = any>(fn: (v: TIn) => Promise<TOut>, invalidate: unknown[][] = []) {
  const qc = useQueryClient();
  return useMutation<TOut, ApiError, TIn>({
    mutationFn: fn,
    onSuccess: () => { invalidate.forEach((k) => qc.invalidateQueries({ queryKey: k })); },
  });
}

export const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function timeAgo(ms: number | null): string {
  if (!ms) return "never";
  const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
