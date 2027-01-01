"""Makes every icon from assets/logo.webp: the emblem without the words, which would be too small to read."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / 'android/app/src/main/res'
logo = Image.open(ROOT / 'assets/logo.webp').convert('RGB')
scale = logo.width / 1254
box = [round(v * scale) for v in (190, 105, 1060, 852)]
night = logo.getpixel((round(30 * scale), round(620 * scale)))


def emblem(size, share):
    """The emblem in the middle of a square, `share` of its width, its edges faded into the background."""
    part = logo.crop(box)
    wide = round(size * share)
    part = part.resize((wide, round(wide * part.height / part.width)), Image.LANCZOS)
    fade = round(wide * 0.035)
    mask = Image.new('L', part.size, 0)
    ImageDraw.Draw(mask).rectangle((fade, fade, part.width - fade, part.height - fade), fill=255)
    out = Image.new('RGB', (size, size), night)
    out.paste(part, ((size - part.width) // 2, (size - part.height) // 2), mask.filter(ImageFilter.GaussianBlur(fade / 2)))
    return out


def shaped(size, share, radius):
    big = emblem(size * 4, share).convert('RGBA')
    mask = Image.new('L', big.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), round(size * 4 * radius), fill=255)
    big.putalpha(mask)
    return big.resize((size, size), Image.LANCZOS)


shaped(512, 0.94, 0.2).save(ROOT / 'public/icon.png', optimize=True)
shaped(256, 0.96, 0.18).save(ROOT / 'public/icon.ico', sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
for name, dp in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    folder = RES / f'mipmap-{name}'
    shaped(round(48 * dp), 0.94, 0.2).save(folder / 'ic_launcher.png', optimize=True)
    shaped(round(48 * dp), 0.80, 0.5).save(folder / 'ic_launcher_round.png', optimize=True)
    # Android shows at most the middle 72 of these 108 units, and may crop that to a circle.
    emblem(round(108 * dp), 0.56).save(folder / 'ic_launcher_foreground.png', optimize=True)
colour = '#%02X%02X%02X' % night
(RES / 'values/ic_launcher_background.xml').write_text(f'<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">{colour}</color>\n</resources>\n', encoding='utf-8')
print('Background', colour)
