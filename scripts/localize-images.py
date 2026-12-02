#!/usr/bin/env python3
"""
Build localized campaign artwork: the AGM photographs carry their text inside the
JPEG, so each locale gets a copy where that text is replaced with the translated
strings from data/i18n/<code>.json.

The English originals are never modified. Localized files are written next to them
as hero-aw2026-<code>.jpg and special-promotion-<code>.jpg, which is exactly what
scripts/build.mjs looks for.
"""
import json
import pathlib
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[1]
CAMPAIGN = ROOT / "src/assets/img/campaign"
FONTS = pathlib.Path("/usr/share/fonts/truetype/liberation")
BOLD = str(FONTS / "LiberationSans-Bold.ttf")
BOLD_ITALIC = str(FONTS / "LiberationSans-BoldItalic.ttf")
REGULAR = str(FONTS / "LiberationSans-Regular.ttf")

ORANGE = (232, 96, 28)
BAR = (232, 69, 28)
WHITE = (255, 255, 255)


def fit(draw, text, font_path, start, max_width, min_size=10):
    """largest font size at which text fits max_width"""
    size = start
    while size > min_size:
        font = ImageFont.truetype(font_path, size)
        if draw.textlength(text, font=font) <= max_width:
            return font
        size -= 1
    return ImageFont.truetype(font_path, min_size)


def vignette(img, box, centre=140, edge=10, colour=(6, 9, 14)):
    """radial dark scrim so drawn white text always has contrast"""
    w, h = box[2] - box[0], box[3] - box[1]
    layer = Image.new("RGBA", (w, h), (*colour, 0))
    px = layer.load()
    rx, ry = w / 2, h / 2
    for y in range(h):
        for x in range(w):
            d = (((x - rx) / rx) ** 2 + ((y - ry) / ry) ** 2) ** 0.5
            a = centre if d < 0.55 else max(edge, int(centre - (centre - edge) * min(1.0, (d - 0.55) / 0.75)))
            px[x, y] = (*colour, a)
    img.alpha_composite(layer, (box[0], box[1]))


def clear_text(img, box, source, blur=16, feather=44):
    """replace a region with a blurred, text-free slice of the same photograph"""
    w, h = box[2] - box[0], box[3] - box[1]
    feather = max(8, min(feather, min(w, h) // 4))
    patch = img.crop(source).convert("RGB").resize((w, h), Image.LANCZOS)
    patch = patch.filter(ImageFilter.GaussianBlur(blur)).convert("RGBA")
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rectangle([feather // 2, feather // 2, w - feather // 2, h - feather // 2], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(feather / 2))
    img.paste(patch, (box[0], box[1]), mask)


def plate(base, box, alpha=250, feather=40, colour=(9, 13, 19)):
    """soft-edged opaque plate; padded canvas so the blur cannot dilute the centre"""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    # keep the blur small enough that the centre of the plate stays opaque
    feather = max(8, min(feather, min(w, h) // 4))
    pad = feather * 2
    layer = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    ImageDraw.Draw(layer).rectangle(
        [pad + feather // 2, pad + feather // 2, pad + w - feather // 2, pad + h - feather // 2],
        fill=(*colour, alpha)
    )
    layer = layer.filter(ImageFilter.GaussianBlur(feather / 2))
    base.alpha_composite(layer, (x0 - pad, y0 - pad))


def scrim(img, box, top_alpha, bottom_alpha, colour=(7, 11, 16)):
    """vertical dark gradient inside box"""
    height = box[3] - box[1]
    layer = Image.new("RGBA", (box[2] - box[0], height))
    px = layer.load()
    for y in range(height):
        a = int(top_alpha + (bottom_alpha - top_alpha) * (y / max(1, height - 1)))
        for x in range(layer.size[0]):
            px[x, y] = (*colour, a)
    img.alpha_composite(layer, (box[0], box[1]))


def gradient_plate(img, box, colour_a=(19, 26, 34), colour_b=(11, 15, 20), feather=60):
    """opaque panel with a soft right/bottom edge — a deliberate design element"""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    layer = Image.new("RGBA", (w, h))
    px = layer.load()
    for y in range(h):
        for x in range(w):
            t = (x / max(1, w - 1) + y / max(1, h - 1)) / 2
            px[x, y] = tuple(int(colour_a[i] + (colour_b[i] - colour_a[i]) * t) for i in range(3)) + (255,)
    pad = feather * 2
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    mask = Image.new("L", canvas.size, 0)
    ImageDraw.Draw(mask).rectangle([pad - feather, pad - feather, pad + w + feather, pad + h + feather], fill=255)
    # keep the plate anchored to the left and top edges: only the far edges fade
    ImageDraw.Draw(mask).rectangle([0, 0, pad, canvas.size[1]], fill=255)
    ImageDraw.Draw(mask).rectangle([0, 0, canvas.size[0], pad], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(feather / 2))
    canvas.paste(layer, (pad, pad))
    img.paste(canvas, (x0 - pad, y0 - pad), mask)


def hero(en, loc, code):
    """localized wide banner: photo kept on the right, translated text on a designed panel"""
    img = Image.open(CAMPAIGN / "hero-aw2026.jpg").convert("RGBA")
    W, H = img.size

    # right column: a text-free slice of the same photograph (frost detail + AGM logo)
    logo = img.crop((int(W * 0.795), int(H * 0.05), int(W * 0.930), int(H * 0.28)))
    frost = img.crop((int(W * 0.66), int(H * 0.66), W, H)).resize((int(W * 0.34), H), Image.LANCZOS)
    right = Image.new("RGBA", (int(W * 0.34), H))
    right.paste(frost, (0, 0))
    right.alpha_composite(logo, (int(W * 0.34) - logo.size[0] - int(W * 0.012), int(H * 0.05)))
    img.paste(right, (int(W * 0.66), 0))

    panel = (0, 0, int(W * 0.66), H)
    gradient_plate(img, panel, feather=70)

    copy = loc["copy"]
    x = int(W * 0.055)
    max_w = int(W * 0.58)
    lines = [ln for ln in copy["heroHeadline"].replace("<br>", "\n").split("\n") if ln.strip()]
    d = ImageDraw.Draw(img)

    def layout(scale):
        kf = fit(d, copy["heroKicker"].upper(), BOLD, int(29 * scale), max_w)
        hf = None
        for size in range(int(72 * scale), 22, -1):
            f = ImageFont.truetype(BOLD, size)
            if len(lines) <= 2 and all(d.textlength(ln.upper(), font=f) <= max_w for ln in lines):
                hf = f
                break
        hf = hf or ImageFont.truetype(BOLD, 38)
        inf = fit(d, copy["heroIntro"], REGULAR, int(30 * scale), max_w)
        df = fit(d, copy["heroDates"], REGULAR, int(24 * scale), max_w)
        total = kf.size + 18 + len(lines) * (hf.size + 10) + 22 + inf.size + 14 + df.size
        return kf, hf, inf, df, total

    scale = 1.0
    kf, hf, inf, df, total = layout(scale)
    while total > H - 90 and scale > 0.55:
        scale -= 0.05
        kf, hf, inf, df, total = layout(scale)

    y = (H - total) // 2
    d.text((x, y), copy["heroKicker"].upper(), font=kf, fill=ORANGE)
    y += kf.size + 18
    for ln in lines:
        d.text((x, y), ln.upper(), font=hf, fill=WHITE)
        y += hf.size + 10
    y += 22
    d.text((x, y), copy["heroIntro"], font=inf, fill=WHITE)
    y += inf.size + 14
    d.text((x, y), copy["heroDates"], font=df, fill=(226, 226, 226))

    out = CAMPAIGN / f"hero-aw2026-{code}.jpg"
    img.convert("RGB").save(out, quality=88, optimize=True, progressive=True)
    return out


def promo(en, loc, code, saving_label):
    """localized section banner: cropped text-free photograph + translated text band"""
    src = Image.open(CAMPAIGN / "special-promotion.jpg").convert("RGBA")
    W, H = src.size
    sec = loc["sections"]["agm-special-promotion"]

    # the photo between the baked kicker and the baked label carries no text
    photo = src.crop((0, int(H * 0.20), W, int(H * 0.455))).resize((W, int(H * 0.55)), Image.LANCZOS)

    img = Image.new("RGBA", (W, H))
    img.paste(photo, (0, 0))

    band_top = int(H * 0.55)
    band = Image.new("RGBA", (W, H - band_top))
    bp = band.load()
    for y in range(band.size[1]):
        t = y / max(1, band.size[1] - 1)
        shade = int(18 + 8 * (1 - t))
        for x in range(W):
            bp[x, y] = (shade, shade + 3, shade + 8, 255)
    img.paste(band, (0, band_top))

    d = ImageDraw.Draw(img)
    centre = lambda text, font, y, fill=WHITE: d.text(((W - d.textlength(text, font=font)) / 2, y), text, font=font, fill=fill)

    label = sec["title"].upper()
    f = fit(d, label, BOLD, 25, W - 60)
    centre(label, f, band_top + 12)

    saving = saving_label.upper()
    f = fit(d, saving, BOLD, 42, W - 50)
    centre(saving, f, band_top + 46)

    bar = (int(W * 0.06), band_top + 100, W - int(W * 0.06), band_top + 132)
    d.rectangle(bar, fill=BAR)
    cta = (sec["spotlightCta"] or loc["copy"]["navCompareCta"]).upper()
    f = fit(d, cta, BOLD, 20, bar[2] - bar[0] - 24)
    d.text(((W - d.textlength(cta, font=f)) / 2, bar[1] + (bar[3] - bar[1] - f.size) / 2 - 1), cta, font=f, fill=WHITE)

    dates = sec["validity"]
    f = fit(d, dates, REGULAR, 14, W - 30)
    centre(dates, f, band_top + 145, fill=(232, 232, 232))

    out = CAMPAIGN / f"special-promotion-{code}.jpg"
    img.convert("RGB").save(out, quality=89, optimize=True, progressive=True)
    return out


def main():
    en = json.loads((ROOT / "data/i18n/en.json").read_text(encoding="utf-8"))
    codes = sys.argv[1:] or ["es", "fr", "de", "it", "pl"]
    for code in codes:
        loc = json.loads((ROOT / f"data/i18n/{code}.json").read_text(encoding="utf-8"))
        amount = 670
        saving = loc["ui"]["savingUpTo"].replace("{amount}", "")
        # integer money formatting per locale, same rule the page uses
        import locale as _locale
        formatted = f"{amount} €"
        if code in ("en",):
            formatted = f"€{amount}"
        saving_label = f"{saving.strip()} {formatted}".strip()
        h = hero(en, loc, code)
        p = promo(en, loc, code, saving_label)
        print(f"{code}: {h.name} {h.stat().st_size // 1024} kB | {p.name} {p.stat().st_size // 1024} kB")


if __name__ == "__main__":
    main()
