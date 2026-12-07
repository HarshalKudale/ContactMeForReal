/** The page a visitor lands on after posting a plain HTML form. */
export function page(title: string, message: string, ok: boolean): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f6f6;color:#111}
main{background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:32px 36px;max-width:420px;text-align:center}
h1{font-size:20px;margin:0 0 8px;color:${ok ? "#15803d" : "#b91c1c"}}p{margin:0;color:#555}
@media(prefers-color-scheme:dark){body{background:#111;color:#eee}main{background:#1b1b1b;border-color:#333}p{color:#aaa}}</style>
<main><h1>${esc(title)}</h1><p>${esc(message)}</p></main>`;
}
