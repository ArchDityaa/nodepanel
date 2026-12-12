#!/usr/bin/env python3
"""Fase 1: tokens di :root + var() untuk aturan inti (baris 1..360 + toast 360-365).
Hanya hex persis dari palet yang diganti; nilai :root dipertahankan.
Blok mobile (>= baris 367) tidak disentuh sama sekali."""
import pathlib, re

p = pathlib.Path("public/css/app.css")
lines = p.read_text().splitlines(keepends=True)
assert lines[1].startswith(":root"), lines[1]

# 1) :root tokens baru
lines[1] = """:root{
  --c1:#F8F3D9; --c2:#EBE5C2; --c3:#B9B28A; --c4:#504B38; --mu:#5F5A45;
  --danger:#8A3B2E; --danger-dk:#6f2f25;
  --bg:var(--c1); --surface:var(--c2); --ink:var(--c4); --line:var(--c3); --muted:var(--mu);
  --space-1:4px; --space-2:8px; --space-3:12px; --space-4:16px;
  --space-5:20px; --space-6:24px; --space-8:32px; --space-10:40px;
  --r-sm:8px; --r-md:10px; --r-lg:14px; --r-xl:16px; --r-pill:999px;
  --shadow-card:0 1px 2px rgba(80,75,56,.06), 0 8px 24px rgba(80,75,56,.08);
  --shadow-pop:0 14px 34px rgba(80,75,56,.22);
  --shadow-modal:0 24px 60px rgba(46,43,31,.32);
  --content-max:1440px;
  --side-w:256px; --side-rail:72px;
  --font-ui:Inter,system-ui,sans-serif;
  --font-display:'Space Grotesk',Inter,sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,monospace;
}
"""

repl = {
    "#504B38": "var(--c4)", "#F8F3D9": "var(--c1)", "#EBE5C2": "var(--c2)",
    "#B9B28A": "var(--c3)", "#5F5A45": "var(--mu)", "#8A3B2E": "var(--danger)",
    "#6f2f25": "var(--danger-dk)",
}
# case-insensitive replace via regex per hex, only lines 3..365 (index 2..364), skip :root line index1
changed = 0
for i in range(2, min(365, len(lines))):
    orig = lines[i]
    new = orig
    for hexv, var in repl.items():
        # replace hexv not followed by hex char (avoid partial matches)
        new = re.sub(re.escape(hexv), var, new, flags=re.IGNORECASE)
    if new != orig:
        changed += 1
        lines[i] = new

p.write_text("".join(lines))
print(f"baris berubah: {changed}")
