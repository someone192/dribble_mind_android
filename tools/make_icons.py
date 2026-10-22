#!/usr/bin/env python3
"""Render the Dribble Mind icon set: a black field with faint silver basketball seams.

  python3 tools/make_icons.py [variant]        write Android resources for one variant (default A)
  python3 tools/make_icons.py --sheet out.png  render a comparison sheet of every variant
"""
import pathlib
import sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / 'android' / 'app' / 'src' / 'main' / 'res'
DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}

# r: ball radius in a 100-unit field · sw: stroke · fade: (inner, mid, outer) opacity of the light falloff
# edge: opacity of the ball outline · cx/cy: ball centre (for cropped variants) · light: centre of the light
VARIANTS = {
    'A': dict(name='Silver seams', r=34, sw=1.3, fade=(0.95, 0.5, 0.04), edge=0.55, cx=50, cy=50, light=(36, 30), rot=-24),
    'B': dict(name='Barely there', r=34, sw=1.0, fade=(0.55, 0.22, 0.0), edge=0.35, cx=50, cy=50, light=(40, 34), rot=-24),
    'C': dict(name='Rim light', r=34, sw=1.2, fade=(1.0, 0.18, 0.0), edge=1.0, cx=50, cy=50, light=(50, 12), rot=-14, rim=True),
    'D': dict(name='Close-up', r=52, sw=1.6, fade=(0.9, 0.4, 0.03), edge=0.5, cx=60, cy=60, light=(34, 30), rot=-24),
}


def seams(cx, cy, r, stroke, paint, rot=-24, edge=0.55):
    """Basketball seam lines on a ball of radius r centred at (cx, cy)."""
    k = r * 0.62  # depth of the side seams
    return f'''
    <g transform="rotate({rot} {cx} {cy})" fill="none" stroke="{paint}" stroke-width="{stroke}" stroke-linecap="round">
      <circle cx="{cx}" cy="{cy}" r="{r}" stroke-opacity="{edge}"/>
      <line x1="{cx}" y1="{cy - r}" x2="{cx}" y2="{cy + r}"/>
      <line x1="{cx - r}" y1="{cy}" x2="{cx + r}" y2="{cy}"/>
      <path d="M {cx - r * 0.70} {cy - r * 0.71} Q {cx - r * 0.70 + k} {cy} {cx - r * 0.70} {cy + r * 0.71}"/>
      <path d="M {cx + r * 0.70} {cy - r * 0.71} Q {cx + r * 0.70 - k} {cy} {cx + r * 0.70} {cy + r * 0.71}"/>
    </g>'''


def defs(v, V):
    f0, f1, f2 = v['fade']
    lx, ly = v['light'][0] * V / 100, v['light'][1] * V / 100
    return f'''<defs>
      <linearGradient id="silver" gradientUnits="userSpaceOnUse" x1="{V * 0.15}" y1="{V * 0.12}" x2="{V * 0.85}" y2="{V * 0.88}">
        <stop offset="0" stop-color="#f4f6f9"/><stop offset="0.38" stop-color="#b9bfc7"/>
        <stop offset="0.62" stop-color="#e3e7ec"/><stop offset="1" stop-color="#5e646c"/>
      </linearGradient>
      <radialGradient id="fade" gradientUnits="userSpaceOnUse" cx="{lx}" cy="{ly}" r="{V * 0.62}">
        <stop offset="0" stop-color="#fff" stop-opacity="{f0}"/><stop offset="0.5" stop-color="#fff" stop-opacity="{f1}"/>
        <stop offset="1" stop-color="#fff" stop-opacity="{f2}"/>
      </radialGradient>
      <mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="{V}" height="{V}"><rect width="{V}" height="{V}" fill="url(#fade)"/></mask>
      <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="{lx}" cy="{ly}" r="{V * 0.45}">
        <stop offset="0" stop-color="#2a2d32" stop-opacity="0.55"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="field" cx="0.4" cy="0.32" r="0.9">
        <stop offset="0" stop-color="#121316"/><stop offset="1" stop-color="#000"/>
      </radialGradient>
      <clipPath id="ballclip"><circle cx="{v['cx'] * V / 100}" cy="{v['cy'] * V / 100}" r="{v['r'] * V / 100 + 0.01}"/></clipPath>
    </defs>'''


def ball(v, V):
    s = V / 100
    cx, cy, r = v['cx'] * s, v['cy'] * s, v['r'] * s
    out = f'<circle cx="{cx}" cy="{cy}" r="{r + 6 * s}" fill="url(#glow)" clip-path="url(#ballclip)"/>'
    if v.get('rim'):
        # light catching the top edge of the ball
        out += f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="url(#silver)" stroke-width="{v["sw"] * s * 1.6}" mask="url(#m)"/>'
    out += f'<g mask="url(#m)">{seams(cx, cy, r, v["sw"] * s, "url(#silver)", v["rot"], v["edge"])}</g>'
    return out


def svg(v, kind, px):
    """kind: fg (adaptive foreground), mono, legacy, round, stat, tile (preview square)."""
    if kind == 'mono':
        body = seams(54, 54, 27, 2.6, '#ffffff', v['rot'], 1)
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="{px}" height="{px}">{body}</svg>'
    if kind == 'stat':
        body = seams(50, 50, 40, 7.5, '#ffffff', v['rot'], 1)
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="{px}" height="{px}">{body}</svg>'
    if kind == 'fg':
        # 108-unit canvas; the visible 72-unit centre maps onto the 100-unit design
        V = 108
        inner = f'<g transform="translate(18 18) scale(0.72)">{defs(v, 100)}{ball(v, 100)}</g>'
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {V} {V}" width="{px}" height="{px}">{inner}</svg>'
    bg = '<circle cx="50" cy="50" r="50" fill="url(#field)"/>' if kind == 'round' else \
        f'<rect width="100" height="100" rx="{0 if kind == "tile" else 18}" fill="url(#field)"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="{px}" height="{px}">{defs(v, 100)}{bg}{ball(v, 100)}</svg>'


def render(page, v, kind, px, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    page.set_viewport_size({'width': px, 'height': px})
    page.set_content(f'<html><body style="margin:0;background:transparent">{svg(v, kind, px)}</body></html>')
    page.locator('svg').screenshot(path=str(path), omit_background=True)


def sheet(page, out):
    cells = ''
    for key, v in VARIANTS.items():
        big = svg(v, 'tile', 240).replace('<svg ', '<svg style="border-radius:50%;display:block" ', 1)
        small = svg(v, 'tile', 96).replace('<svg ', '<svg style="border-radius:24px;display:block" ', 1)
        cells += f'''<div class="cell"><div class="big">{big}</div><div class="row">{small}<div class="lab"><b>{key}</b><span>{v["name"]}</span></div></div></div>'''
    html = f'''<html><head><style>
      body{{margin:0;background:#2a2f37;font-family:Arial,sans-serif;color:#eef1f5}}
      .wrap{{display:grid;grid-template-columns:repeat(4,280px);gap:24px;padding:28px}}
      .cell{{display:flex;flex-direction:column;align-items:center;gap:18px}}
      .row{{display:flex;align-items:center;gap:16px;width:240px}}
      .lab{{display:flex;flex-direction:column;gap:4px}} .lab b{{font-size:34px}} .lab span{{font-size:17px;color:#b8c0cc}}
    </style></head><body><div class="wrap" id="w">{cells}</div></body></html>'''
    page.set_viewport_size({'width': 1240, 'height': 460})
    page.set_content(html)
    page.locator('#w').screenshot(path=str(out))


with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(device_scale_factor=1)
    if len(sys.argv) > 2 and sys.argv[1] == '--sheet':
        sheet(page, pathlib.Path(sys.argv[2]))
    else:
        v = VARIANTS[sys.argv[1] if len(sys.argv) > 1 else 'A']
        for d, f in DENS.items():
            render(page, v, 'fg', round(108 * f), RES / f'mipmap-{d}' / 'ic_launcher_foreground.png')
            render(page, v, 'mono', round(108 * f), RES / f'mipmap-{d}' / 'ic_launcher_monochrome.png')
            render(page, v, 'legacy', round(48 * f), RES / f'mipmap-{d}' / 'ic_launcher.png')
            render(page, v, 'round', round(48 * f), RES / f'mipmap-{d}' / 'ic_launcher_round.png')
            render(page, v, 'stat', round(24 * f), RES / f'drawable-{d}' / 'ic_stat_dm.png')
    b.close()
print('done')
