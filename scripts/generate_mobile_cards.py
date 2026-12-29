"""Generate lightweight WebP card images for mobile portrait viewports.

Usage:
    python scripts/generate_mobile_cards.py
"""

from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "public" / "cards"
OUT_DIR = ROOT / "public" / "cards_mobile"

MAX_SIDE = 360
QUALITY = 76
EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in SRC_DIR.iterdir() if p.is_file() and p.suffix.lower() in EXTS)
    total_src = 0
    total_out = 0
    generated = 0

    for src in files:
        out = OUT_DIR / f"{src.stem}.webp"
        total_src += src.stat().st_size

        if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
            total_out += out.stat().st_size
            continue

        with Image.open(src) as im:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                im = im.convert("RGBA")
            else:
                im = im.convert("RGB")
            resample = getattr(Image, "Resampling", Image).LANCZOS
            im.thumbnail((MAX_SIDE, MAX_SIDE), resample)
            im.save(out, "WEBP", quality=QUALITY, method=6)
            generated += 1

        total_out += out.stat().st_size

    src_mb = total_src / (1024 * 1024)
    out_mb = total_out / (1024 * 1024)
    ratio = (1 - total_out / total_src) * 100 if total_src else 0.0
    print(f"Cards: {len(files)} (generated {generated})")
    print(f"Original: {src_mb:.2f} MB -> Mobile WebP: {out_mb:.2f} MB (-{ratio:.1f}%)")


if __name__ == "__main__":
    main()
