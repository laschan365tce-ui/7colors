#!/usr/bin/env python3
"""
タカラトミー公式カード検索 API からカードデータと画像を取得し、
data/cards/official/{SET}.json と public/cards/{managementNo}.png に保存するスクリプト。

使い方:
  python scripts/fetch_cards.py                   # 新規カード追加 + 不足画像DL
  python scripts/fetch_cards.py --update-existing # 既存公式カードのテキスト・情報も最新化
  python scripts/fetch_cards.py --no-images       # 画像ダウンロードをスキップ
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import http.cookiejar
import json
from pathlib import Path
import re
import sys
import time
from typing import Any, Dict, List, Optional, Tuple
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
OFFICIAL_DIR = ROOT / "data" / "cards" / "official"
IMG_DIR = ROOT / "public" / "cards"

ORIGIN = "https://www.takaratomy.co.jp"
API_BASE = f"{ORIGIN}/products/nijisanji-7colors/api1.0/card-search"
IMG_BASE = f"{ORIGIN}/products/nijisanji-7colors/card-search/images/card"
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
CONCURRENCY = 4
DELAY_SEC = 0.04

CARD_TYPE_MAP = {
    "チャンネル": "CHANNEL",
    "ライバー": "LIVER",
    "イベント": "EVENT",
    "ステージ": "STAGE",
}

CLASS_MAP = {
    "太陽": "sol",
    "月": "luna",
    "彗星": "comet",
    "星": "stella",
}

COLOR_MAP = {
    "レッド": "R",
    "オレンジ": "O",
    "イエロー": "Y",
    "グリーン": "G",
    "ブルー": "B",
    "アイボリー": "I",
    "ベルベット": "V",
}


def derive_set_code(card_number: str) -> str:
    m = re.match(r"^NJ-([A-Z0-9]+)-", card_number.strip(), re.IGNORECASE)
    if m:
        return m.group(1).upper()
    parts = card_number.strip().split("-")
    if len(parts) >= 2 and parts[1]:
        return parts[1].upper()
    return "OTHER"


def parse_trigger_colors(text: str) -> List[str]:
    m = re.search(r"【?トリガー[：:]\s*([ROYGBIV\s・,、]+)】?", text)
    if not m:
        return []
    found = re.findall(r"[ROYGBIV]", m.group(1))
    seen: List[str] = []
    for c in found:
        if c not in seen:
            seen.append(c)
    return seen


def build_card_text(api_card: Dict[str, Any]) -> str:
    raw_text = str(api_card.get("card_text") or "").strip()
    limited = str(api_card.get("limited") or "").strip()
    if "同じ#" in limited and "限定:同じ#" not in raw_text:
        return f"【限定:同じ#】\n{raw_text}" if raw_text else "【限定:同じ#】"
    return raw_text


def parse_deck_rules(
    text: str, rarity: str, upper_limit: Optional[int]
) -> Dict[str, Any]:
    is_io = rarity.strip().upper().startswith("IO")
    limit = upper_limit if isinstance(upper_limit, int) and upper_limit > 0 else (1 if is_io else 4)
    limited_same_tag = ("限定:同じ#" in text) or ("限定：同じ#" in text)
    m = re.search(r"【限定[：:]\s*(#[^】\s]+)】", text)
    return {
        "upperLimit": limit,
        "limitedSameTag": limited_same_tag,
        "limitedTag": m.group(1) if m else None,
    }


def api_card_to_record(
    api_card: Dict[str, Any], variants: List[Dict[str, Any]]
) -> Dict[str, Any]:
    card_no = str(api_card.get("card_no") or "").strip()
    card_type = CARD_TYPE_MAP.get(str(api_card.get("card_type") or ""), "LIVER")
    classes = [
        CLASS_MAP[c.get("name")]
        for c in (api_card.get("classifications") or [])
        if isinstance(c, dict) and c.get("name") in CLASS_MAP
    ]
    card_class = classes[0] if classes else "sol"
    colors = [
        COLOR_MAP[c.get("name")]
        for c in (api_card.get("colors") or [])
        if isinstance(c, dict) and c.get("name") in COLOR_MAP
    ]
    tags = [
        str(t.get("name") or "").strip()
        for t in (api_card.get("tags") or [])
        if isinstance(t, dict) and str(t.get("name") or "").strip()
    ]
    text = build_card_text(api_card)
    rarity = str(api_card.get("rarity") or "").strip() or "N"
    trigger_colors = parse_trigger_colors(text) if card_type == "CHANNEL" else []
    illustrators = [
        str(i.get("name") or "").strip()
        for i in (api_card.get("illustrators") or [])
        if isinstance(i, dict) and str(i.get("name") or "").strip()
    ]
    illustrator = " / ".join(illustrators) if illustrators else None
    products = [
        str(s.get("name") or "").strip()
        for s in (api_card.get("set_names") or [])
        if isinstance(s, dict) and str(s.get("name") or "").strip()
    ]
    product = " / ".join(products)
    flavor_text = str(api_card.get("flavor_text") or "").strip()

    rec: Dict[str, Any] = {
        "cardNumber": card_no,
        "setCode": derive_set_code(card_no),
        "product": product,
        "rarity": rarity,
        "type": card_type,
        "name": str(api_card.get("card_name") or "").strip(),
        "cardClass": card_class,
        "level": api_card.get("level"),
        "power": api_card.get("power"),
        "colors": colors,
        "triggerColors": trigger_colors,
        "tags": tags,
        "text": text,
        "illustrator": illustrator,
        "deckRules": parse_deck_rules(text, rarity, api_card.get("upper_limit")),
        "abilities": [],
        "variants": variants,
        "source": "official",
        "updatedAt": api_card.get("modified")
        or datetime.now(timezone.utc).isoformat(),
    }
    if len(classes) > 1:
        rec["cardClasses"] = classes
    if flavor_text:
        rec["flavorText"] = flavor_text
    return rec


def fetch_official_cards() -> Tuple[List[Dict[str, Any]], str]:
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    req_form = urllib.request.Request(
        f"{API_BASE}/form.json",
        headers={
            "Cookie": "agecheck=true",
            "X-Requested-With": "XMLHttpRequest",
            "User-Agent": USER_AGENT,
        },
    )
    with opener.open(req_form, timeout=30) as resp:
        form_data = json.loads(resp.read().decode("utf-8"))

    csrf = form_data.get("csrf")
    if not csrf:
        raise RuntimeError("公式APIから CSRF トークンを取得できませんでした")

    cookie_parts = ["agecheck=true"] + [f"{c.name}={c.value}" for c in cj]
    cookie_header = "; ".join(cookie_parts)

    def fetch_page(page: int) -> Dict[str, Any]:
        body = json.dumps({"page": page, "search_type": "card-search"}).encode("utf-8")
        req = urllib.request.Request(
            f"{API_BASE}/result",
            data=body,
            method="POST",
            headers={
                "Cookie": cookie_header,
                "Content-Type": "application/json",
                "X-CSRF-Token": csrf,
                "X-Requested-With": "XMLHttpRequest",
                "User-Agent": USER_AGENT,
            },
        )
        with opener.open(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))

    first = fetch_page(1)
    all_cards = list(first.get("cards") or [])
    total_pages = int(first.get("totalPages") or 1)
    print(f"[公式API] 全 {total_pages} ページを取得中...")

    for page in range(2, total_pages + 1):
        time.sleep(DELAY_SEC)
        data = fetch_page(page)
        all_cards.extend(data.get("cards") or [])
        if page % 5 == 0 or page == total_pages:
            print(f"  ページ取得: {page} / {total_pages} (累計 {len(all_cards)} 件)")

    return all_cards, cookie_header


def download_image(
    management_no: str, cookie_header: str, retries: int = 3
) -> Tuple[str, bool, str]:
    url = f"{IMG_BASE}/{urllib.parse.quote(management_no)}.png"
    dest = IMG_DIR / f"{management_no}.png"
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={"Cookie": cookie_header, "User-Agent": USER_AGENT},
            )
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
            dest.write_bytes(data)
            return management_no, True, ""
        except Exception as e:
            if attempt == retries:
                return management_no, False, str(e)
            time.sleep(0.3 * attempt)
    return management_no, False, "unknown"


def load_existing_official() -> Dict[str, Dict[str, Any]]:
    result: Dict[str, Dict[str, Any]] = {}
    if not OFFICIAL_DIR.exists():
        return result
    for path in sorted(OFFICIAL_DIR.glob("*.json")):
        try:
            items = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("cardNumber"):
                        result[item["cardNumber"]] = item
        except Exception as e:
            print(f"[警告] {path.name} の読み込みに失敗: {e}")
    return result


def save_official_by_set(records: List[Dict[str, Any]]) -> List[str]:
    OFFICIAL_DIR.mkdir(parents=True, exist_ok=True)
    by_set: Dict[str, List[Dict[str, Any]]] = {}
    for rec in records:
        code = re.sub(
            r"[^A-Z0-9_-]",
            "_",
            str(rec.get("setCode") or derive_set_code(rec["cardNumber"])),
            flags=re.IGNORECASE,
        )
        rec["setCode"] = code
        rec["source"] = "official"
        by_set.setdefault(code, []).append(rec)

    written: List[str] = []
    for set_code, items in sorted(by_set.items()):
        items.sort(key=lambda x: x["cardNumber"])
        out_file = OFFICIAL_DIR / f"{set_code}.json"
        out_file.write_text(
            json.dumps(items, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        written.append(set_code)
    return written


def main() -> int:
    parser = argparse.ArgumentParser(description="公式カードデータ＆画像を取得")
    parser.add_argument(
        "--update-existing",
        action="store_true",
        help="既存の公式カードのテキスト・メタデータも公式最新値で上書き更新する",
    )
    parser.add_argument(
        "--no-images",
        action="store_true",
        help="画像ダウンロードをスキップする",
    )
    args = parser.parse_args()

    print("=== [1/2] タカラトミー公式カードDBからデータ取得 ===")
    api_cards, cookie_header = fetch_official_cards()
    print(f"取得完了: 全 {len(api_cards)} エントリ（パラレル・カラー含む）")

    variants_by_card: Dict[str, List[Dict[str, Any]]] = {}
    default_by_card: Dict[str, Dict[str, Any]] = {}

    for c in api_cards:
        card_no = str(c.get("card_no") or "").strip()
        mgmt_no = str(c.get("management_no") or "").strip()
        if not card_no or not mgmt_no:
            continue

        if card_no not in default_by_card or mgmt_no == card_no:
            default_by_card[card_no] = c

        vlist = variants_by_card.setdefault(card_no, [])
        if not any(v["managementNo"] == mgmt_no for v in vlist):
            illustrators = [
                str(i.get("name") or "").strip()
                for i in (c.get("illustrators") or [])
                if isinstance(i, dict) and str(i.get("name") or "").strip()
            ]
            products = [
                str(s.get("name") or "").strip()
                for s in (c.get("set_names") or [])
                if isinstance(s, dict) and str(s.get("name") or "").strip()
            ]
            vlist.append(
                {
                    "managementNo": mgmt_no,
                    "rarity": str(c.get("rarity") or "").strip(),
                    "illustrator": " / ".join(illustrators) if illustrators else None,
                    "product": " / ".join(products),
                    "isDefault": mgmt_no == card_no,
                }
            )

    for vlist in variants_by_card.values():
        vlist.sort(key=lambda v: (0 if v["isDefault"] else 1, v["managementNo"]))

    merged = load_existing_official()
    added: List[str] = []
    updated: List[str] = []

    for card_no, api_card in sorted(default_by_card.items()):
        if api_card.get("card_type") == "カラー":
            continue
        variants = variants_by_card.get(card_no, [])
        incoming = api_card_to_record(api_card, variants)
        existing = merged.get(card_no)

        if existing is None:
            merged[card_no] = incoming
            added.append(f"{card_no} [{incoming['type']}] {incoming['name']}")
        elif args.update_existing:
            # 既に解析済みの abilities は後段の parse_effects.py で再生成されるが、
            # テキストが変わっていなければ既存 abilities を引き継ぐ
            if existing.get("text") == incoming.get("text") and existing.get("abilities"):
                incoming["abilities"] = existing["abilities"]
            changed = (
                existing.get("text") != incoming.get("text")
                or existing.get("name") != incoming.get("name")
                or existing.get("power") != incoming.get("power")
                or existing.get("level") != incoming.get("level")
                or len(existing.get("variants") or []) != len(variants)
            )
            merged[card_no] = incoming
            if changed:
                updated.append(f"{card_no} {incoming['name']}")
        else:
            # 新規パラレル画像が増えた場合のみ variants を補完
            if len(existing.get("variants") or []) != len(variants):
                existing["variants"] = variants

    written_sets = save_official_by_set(list(merged.values()))
    print(f"保存先: data/cards/official/ ({', '.join(written_sets)})")
    print(f"  新規追加: {len(added)} 枚 / 更新: {len(updated)} 枚 / 総計: {len(merged)} 枚")
    for line in added[:20]:
        print(f"    + {line}")
    if len(added) > 20:
        print(f"    ... ほか {len(added) - 20} 枚")

    if not args.no_images:
        IMG_DIR.mkdir(parents=True, exist_ok=True)
        unique_mgmts = sorted(
            {
                str(c.get("management_no") or "").strip()
                for c in api_cards
                if str(c.get("management_no") or "").strip()
            }
        )
        missing = [m for m in unique_mgmts if not (IMG_DIR / f"{m}.png").exists()]
        print(f"\n=== [2/2] カード画像チェック: 全 {len(unique_mgmts)} 枚中 不足 {len(missing)} 枚 ===")
        if missing:
            ok_count = 0
            failures: List[Tuple[str, str]] = []
            with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
                futures = [pool.submit(download_image, m, cookie_header) for m in missing]
                for idx, fut in enumerate(as_completed(futures), 1):
                    mgmt_no, ok, err = fut.result()
                    if ok:
                        ok_count += 1
                    else:
                        failures.append((mgmt_no, err))
                    if idx % 20 == 0 or idx == len(missing):
                        print(f"  DL進捗: {idx} / {len(missing)} (失敗: {len(failures)})")
            print(f"画像ダウンロード完了: 成功 {ok_count} 枚 / 失敗 {len(failures)} 枚")
            if failures:
                for m, err in failures[:10]:
                    print(f"  [失敗] {m}: {err}")
                return 1
    else:
        print("画像ダウンロードは --no-images によりスキップしました。")

    return 0


if __name__ == "__main__":
    sys.exit(main())
