/** Eight well-separated hues, so two inboxes rarely look alike (a free hash over 360 degrees often lands two blues side by side). */
const INBOX_HUES = [25, 150, 250, 330, 85, 200, 290, 118];

/** The little colour dot that tells inboxes apart, the way labels do in a mail client. */
export function InboxDot({ id }: { id: string }) {
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  return <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: `oklch(0.7 0.15 ${INBOX_HUES[hash % INBOX_HUES.length]})` }} />;
}
