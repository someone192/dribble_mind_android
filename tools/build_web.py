#!/usr/bin/env python3
"""Build every flavour of Dribble Mind from web/src.

  www/                  Android app (Capacitor webDir): offline fonts, capacitor.js, separate scripts
  dist/claude.html      page published as the Claude artifact (synced stats, no microphone)
  dist/pages/index.html standalone web copy for GitHub Pages (voice in Chrome, local stats)
"""
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'web' / 'src'
WWW = ROOT / 'www'
DIST = ROOT / 'dist'

FONTS = [
    ('Barlow', 400, 'barlow', 'barlow-latin-400-normal.woff2'),
    ('Barlow', 500, 'barlow', 'barlow-latin-500-normal.woff2'),
    ('Barlow', 600, 'barlow', 'barlow-latin-600-normal.woff2'),
    ('Barlow Condensed', 500, 'barlow-condensed', 'barlow-condensed-latin-500-normal.woff2'),
    ('Barlow Condensed', 600, 'barlow-condensed', 'barlow-condensed-latin-600-normal.woff2'),
    ('Barlow Condensed', 700, 'barlow-condensed', 'barlow-condensed-latin-700-normal.woff2'),
    ('Barlow Condensed', 800, 'barlow-condensed', 'barlow-condensed-latin-800-normal.woff2'),
]

head = (SRC / 'head.html').read_text()
logic = (SRC / 'logic.js').read_text()
app = (SRC / 'app.js').read_text()
js = logic + '\n' + app

RESET = 'body{margin:0}[hidden]{display:none!important}img{max-width:100%}'
SAFE = ':root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}'


def skeleton(inner_head, body, lang='en'):
    return ('<!doctype html>\n<html lang="%s"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
            '<style>%s</style>\n%s</head><body>\n%s</body></html>\n') % (lang, RESET, inner_head, body)


# ---- Android www ----
if WWW.exists():
    shutil.rmtree(WWW)
(WWW / 'fonts').mkdir(parents=True)
font_css = []
for family, weight, pkg, fname in FONTS:
    shutil.copy(ROOT / 'node_modules' / '@fontsource' / pkg / 'files' / fname, WWW / 'fonts' / fname)
    font_css.append('@font-face{font-family:"%s";font-style:normal;font-weight:%d;font-display:swap;src:url(fonts/%s) format("woff2")}'
                    % (family, weight, fname))
native_head = re.sub(r'<link [^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\n?', '', head)
native_head = native_head.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '')
native_head = '<style>%s%s</style>\n%s' % (''.join(font_css), SAFE, native_head)
shutil.copy(ROOT / 'node_modules' / '@capacitor' / 'core' / 'dist' / 'capacitor.js', WWW / 'capacitor.js')
(WWW / 'logic.js').write_text(logic)
(WWW / 'app.js').write_text(app)
(WWW / 'index.html').write_text(skeleton(
    native_head,
    '<script src="capacitor.js"></script>\n<script src="logic.js"></script>\n<script src="app.js"></script>\n'))

# ---- Claude artifact + GitHub Pages copy ----
(DIST / 'pages').mkdir(parents=True, exist_ok=True)
(DIST / 'claude.html').write_text(head + '<script>\n' + js + '\n</script>\n')
(DIST / 'pages' / 'index.html').write_text(skeleton(head + '<style>' + SAFE + '</style>\n', '<script>\n' + js + '\n</script>\n'))
print('built www/, dist/claude.html, dist/pages/index.html')
