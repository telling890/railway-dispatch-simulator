# -*- coding: utf-8 -*-
"""把 index.html + css + 全部 js 内联成一个自包含的 game.html（exe 内置用）"""
import io, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'tools', 'build')
os.makedirs(OUT_DIR, exist_ok=True)

html = io.open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()

# CSS 内联
def css_repl(m):
    href = m.group(1)
    p = os.path.join(ROOT, href.replace('/', os.sep))
    css = io.open(p, encoding='utf-8').read()
    return '<style>\n/* ' + href + ' */\n' + css + '\n</style>'

html, n_css = re.subn(r'<link\s+rel="stylesheet"\s+href="([^"]+)"\s*/?>', css_repl, html)

# JS 内联
def js_repl(m):
    src = m.group(1)
    p = os.path.join(ROOT, src.replace('/', os.sep))
    js = io.open(p, encoding='utf-8').read()
    # 防止字符串里出现 </script> 提前闭合
    js = js.replace('</script', '<\\/script')
    return '<script>\n/* ' + src + ' */\n' + js + '\n</script>'

html, n_js = re.subn(r'<script\s+src="([^"]+)"\s*>\s*</script>', js_repl, html)

# 残留的 src= 引用（应该没有了）
leftover = re.findall(r'(?:src|href)="(?!data:|#)([^"]+)"', html)
leftover = [x for x in leftover if not x.startswith('http')]

out = os.path.join(OUT_DIR, 'game.html')
io.open(out, 'w', encoding='utf-8', newline='\n').write(html)
print('内联 %d 个 css, %d 个 js -> %s (%.1f KB)' % (n_css, n_js, out, os.path.getsize(out) / 1024))
print('外部引用残留:', leftover if leftover else '无')
