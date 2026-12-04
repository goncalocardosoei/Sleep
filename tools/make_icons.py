"""
Gera os ícones PNG da PWA (lua sobre fundo noturno).
Só precisas de correr isto se quiseres mudar o ícone:
    pip install pillow
    python3 tools/make_icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent.parent / "mobile" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make(size: int) -> Image.Image:
    S = size * 4  # desenha em ponto grande e reduz (antialiasing)
    img = Image.new("RGB", (S, S))
    top, bottom = (49, 27, 146), (7, 11, 32)  # roxo → azul-noite
    px = img.load()
    for y in range(S):
        c = lerp(top, bottom, y / (S - 1))
        for x in range(S):
            px[x, y] = c

    # Brilho suave atrás da lua
    glow = Image.new("L", (S, S), 0)
    ImageDraw.Draw(glow).ellipse([S * .22, S * .2, S * .78, S * .76], fill=110)
    glow = glow.filter(ImageFilter.GaussianBlur(S * .08))
    img = Image.composite(Image.new("RGB", (S, S), (139, 92, 246)), img, glow)

    # Lua em quarto crescente = círculo menos círculo deslocado
    moon = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(moon)
    r = S * .27
    cx, cy = S * .5, S * .5
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    r2 = S * .23
    ox, oy = cx + S * .13, cy - S * .1
    d.ellipse([ox - r2, oy - r2, ox + r2, oy + r2], fill=0)
    img = Image.composite(Image.new("RGB", (S, S), (240, 236, 255)), img, moon)

    # Estrelas
    d = ImageDraw.Draw(img)
    for sx, sy, sr in [(.70, .30, .012), (.78, .48, .008), (.64, .66, .007), (.30, .26, .006)]:
        d.ellipse([S * (sx - sr), S * (sy - sr), S * (sx + sr), S * (sy + sr)], fill=(255, 255, 255))

    return img.resize((size, size), Image.LANCZOS)


for name, size in [("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180), ("favicon-32.png", 32)]:
    make(size).save(OUT / name, optimize=True)
    print("✔", OUT / name)
