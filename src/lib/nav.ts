/** Only ever go back to a page inside this app, never to a link someone put in the address bar. */
export function safeReturn(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  return raw;
}

/** Account settings → Cloudflare, remembering the page that asked for it so setup can send you straight back. */
export function cloudflareSetupLink(returnTo: string): string {
  return `/settings?tab=cloudflare&return=${encodeURIComponent(returnTo)}`;
}
