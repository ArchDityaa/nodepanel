#!/usr/bin/env bash
set -u
CSS=public/css/app.css
echo "== token root ==";        grep -n ":root" "$CSS" | head -1
echo "== hex hardcode di CSS =="; grep -oE '#[0-9A-Fa-f]{6}' "$CSS" | wc -l
echo "== inline color di JS ==";  grep -rEo '#[0-9A-Fa-f]{6}' public/js --include='*.js' | wc -l
echo "== sticky topbar? ==";      grep -nE 'position: sticky' "$CSS" | head -3 || echo "TIDAK ADA (expected sebelum F2)"
echo "== max-width main? ==";     grep -nE 'max-width: var\(--content-max\)' "$CSS" || echo "TIDAK ADA (expected sebelum F1)"
echo "== prefers-reduced-motion di app.css? =="; grep -c "prefers-reduced-motion" "$CSS" || true
echo "== breakpoint =="; grep -oE '@media[^{]+' "$CSS" | sort | uniq -c
