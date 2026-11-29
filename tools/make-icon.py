# -*- coding: utf-8 -*-
"""生成启动器图标：深色圆角底 + 咽喉图形（一条正线扇出三股道）"""
import os
from PIL import Image, ImageDraw

S = 256
BG = (10, 20, 30, 255)
EDGE = (29, 58, 74, 255)
RAIL = (207, 228, 247, 255)
ACC = (53, 230, 161, 255)

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 圆角底板
d.rounded_rectangle([4, 4, S - 5, S - 5], radius=52, fill=BG, outline=EDGE, width=4)

# 三条站台线
for y in (88, 128, 168):
    d.rounded_rectangle([74, y - 7, 202, y + 7], radius=7, fill=RAIL)

# 正线（左侧竖干，绿色）
d.rounded_rectangle([50, 66, 66, 190], radius=8, fill=ACC)

# 两处道岔斜线
d.polygon([(66, 128), (66, 152), (78, 88), (78, 64)], fill=ACC)
d.polygon([(66, 104), (66, 128), (78, 168), (78, 192)], fill=ACC)

# 信号灯
d.ellipse([186, 168 - 20, 186 + 26, 168 + 6], fill=ACC)

os.makedirs(os.path.join(os.path.dirname(__file__), "build"), exist_ok=True)
out = os.path.join(os.path.dirname(__file__), "build", "icon.ico")
img.save(out, sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print("icon ->", out, os.path.getsize(out), "bytes")
