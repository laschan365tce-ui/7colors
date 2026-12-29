#!/usr/bin/env python3
"""
data/cards/official/*.json のカードテキスト原文をルールベースで構文解析し、
Step 2 宣言的エフェクト（abilities[]: timing / condition / cost / targetFilter / actions）
を自動実装するスクリプト。

使い方:
  python scripts/parse_effects.py             # 解析して official/*.json に書き込み + レポート出力
  python scripts/parse_effects.py --dry-run   # ファイルを書き換えずに変換率と未解析一覧を確認
  python scripts/parse_effects.py --include-custom  # custom.json も対象に含める

※ ルールを追加・調整したい場合は、下部の parse_condition / parse_cost / parse_actions 関数を
   自由に編集してください。
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
OFFICIAL_DIR = ROOT / "data" / "cards" / "official"
CUSTOM_FILE = ROOT / "data" / "cards" / "custom.json"
REPORT_FILE = ROOT / "data" / "cards" / "parse_report.txt"


# =====================================================================
# 1. タイミング・キーワード・カテゴリ判定
# =====================================================================

def parse_trigger_colors(block: str) -> List[str]:
    m = re.search(r"【?トリガー[：:]\s*([ROYGBIV\s・,、]+)】?", block)
    if not m:
        return []
    found = re.findall(r"[ROYGBIV]", m.group(1))
    seen: List[str] = []
    for c in found:
        if c not in seen:
            seen.append(c)
    return seen


def detect_timing(block: str, card_type: str) -> str:
    if re.search(r"【?トリガー[：:]", block):
        return "trigger"
    if "【起動メイン】" in block:
        return "activate_main"
    if "【登場時】" in block:
        return "on_play"
    if "攻撃かカラーコールを中止し、このカードとバトルする" in block:
        return "on_attacked"
    if any(k in block for k in ("【カラーコール成功時】", "カラーコールした時", "カラーコールに成功した時")):
        return "on_color_call"
    if any(k in block for k in ("【バトル勝利時】", "バトルに勝利した時", "攻撃した時")):
        return "on_battle_win"
    if "タテになった時" in block:
        return "on_stand"
    if "ターン終了時" in block:
        return "on_turn_end"
    if "メインフェイズ開始時" in block:
        return "on_main_start"
    if "バトルによってログに置かれた時" in block:
        return "on_battle_lose"
    if "ログに置かれた時" in block or "ログに置かれる" in block:
        return "on_sent_to_log"
    if "攻撃された時" in block or "中止する" in block:
        return "on_attacked"
    if "相手のターン中" in block:
        return "on_opp_turn"
    if "自分のターン中" in block:
        return "on_my_turn"
    if card_type.upper() == "EVENT":
        return "event"
    return "continuous"


def detect_keywords(block: str) -> List[str]:
    out: List[str] = []
    if "攻撃かカラーコールを中止し、このカードとバトルする" in block:
        out.append("blocker")
    if "このカードでSPコールする" in block:
        out.append("sp_call")
    return out


def detect_categories(block: str) -> List[str]:
    cats: List[str] = []
    if "引く" in block:
        cats.append("draw")
    if "デッキの上から" in block or "デッキを見て" in block:
        cats.append("deck_search")
    if "自分のログの" in block or "自分のログから" in block:
        cats.append("log_recycle")
    if re.search(r"パワー.*[+-]\d|パワーを.*分\+", block):
        cats.append("power_mod")
    if any(k in block for k in ("タテに", "ヨコに", "タテにならない")):
        cats.append("orientation_control")
    if "カラーカード" in block:
        cats.append("color_control")
    if (
        any(k in block for k in ("相手のライバー", "相手のパワー", "相手のヨコの"))
        and any(k in block for k in ("ログに置", "手札に戻"))
    ):
        cats.append("removal")
    if "登場させ" in block:
        cats.append("summon")
    if any(k in block for k in ("中止する", "代わりに", "攻撃かカラーコールを中止し")):
        cats.append("defense")
    if "このカードの下に置" in block or "このカードの下のカード" in block:
        cats.append("under_card")
    return cats


# =====================================================================
# 2. 対象フィルタ（CardFilterExpr: AND / OR / NOT）解析
# =====================================================================

def parse_card_filter_phrase(
    phrase: str,
    default_owner: Optional[str] = None,
    default_zone: Optional[str] = None,
    default_type: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    children: List[Dict[str, Any]] = []

    # 所有者
    if "相手の" in phrase:
        children.append({"field": "owner", "value": "opp"})
    elif "自分の" in phrase:
        children.append({"field": "owner", "value": "self"})
    elif default_owner:
        children.append({"field": "owner", "value": default_owner})

    # ゾーン
    if "ログの" in phrase or "ログから" in phrase:
        children.append({"field": "zone", "value": "log"})
    elif "手札の" in phrase or "手札から" in phrase:
        children.append({"field": "zone", "value": "hand"})
    elif "デッキ" in phrase:
        children.append({"field": "zone", "value": "deck"})
    elif default_zone:
        children.append({"field": "zone", "value": default_zone})

    # 種別
    if "ライバー" in phrase:
        children.append({"field": "type", "value": "liver"})
    elif "イベント" in phrase:
        children.append({"field": "type", "value": "event"})
    elif "ステージ" in phrase:
        children.append({"field": "type", "value": "stage"})
    elif default_type:
        children.append({"field": "type", "value": default_type})

    # 自身と同じ#
    if "このカードと同じ#" in phrase:
        children.append({"field": "same_tag_as_self", "value": True})

    # 自身以外
    if "他の" in phrase or "このカード以外の" in phrase:
        children.append({"field": "is_self", "value": False})

    # 「〇〇」以外の（NOT）
    for neg_name in re.findall(r"「([^」]+)」以外", phrase):
        children.append({"logic": "NOT", "child": {"field": "name", "value": neg_name}})

    # 「〇〇」の（肯定名。ただし「〜以外」に含まれないもの）
    cleaned_for_name = re.sub(r"「[^」]+」以外", "", phrase)
    names = re.findall(r"「([^」]+)」", cleaned_for_name)
    if len(names) == 1:
        children.append({"field": "name", "value": names[0]})
    elif len(names) > 1:
        children.append(
            {"logic": "OR", "children": [{"field": "name", "value": n} for n in names]}
        )

    # #タグ
    tags = re.findall(r"(#[^\s、。「」を持つ]+)", phrase)
    # 末尾に「を持」などがつかないようクリーンアップ
    clean_tags: List[str] = []
    for t in tags:
        t = re.sub(r"(を持.*|の.*|か.*|と.*)$", "", t).strip()
        if t and t != "#" and t not in clean_tags:
            clean_tags.append(t)
    if len(clean_tags) == 1:
        children.append({"field": "tag", "value": clean_tags[0]})
    elif len(clean_tags) > 1:
        children.append(
            {"logic": "OR", "children": [{"field": "tag", "value": t} for t in clean_tags]}
        )

    # レベル条件（例: Lv4かLv5 / Lv2以下 / Lv3以上 / Lv1）
    m_lv_or = re.search(r"Lv(\d+)かLv(\d+)", phrase)
    if m_lv_or:
        children.append(
            {
                "logic": "OR",
                "children": [
                    {"field": "level", "op": "==", "value": int(m_lv_or.group(1))},
                    {"field": "level", "op": "==", "value": int(m_lv_or.group(2))},
                ],
            }
        )
    else:
        m_lv = re.search(r"Lv(\d+)(以下|以上)?", phrase)
        if m_lv:
            lv = int(m_lv.group(1))
            qual = m_lv.group(2)
            op = "<=" if qual == "以下" else (">=" if qual == "以上" else "==")
            children.append({"field": "level", "op": op, "value": lv})

    # パワー条件（例: パワー8000以下）
    m_pw = re.search(r"パワー(\d+)(以下|以上)", phrase)
    if m_pw:
        pw = int(m_pw.group(1))
        op = "<=" if m_pw.group(2) == "以下" else ">="
        children.append({"field": "power", "op": op, "value": pw})

    # 向き（ヨコ / タテ）
    if "ヨコの" in phrase:
        children.append({"field": "orientation", "value": "horizontal"})
    elif "タテの" in phrase:
        children.append({"field": "orientation", "value": "vertical"})

    # 色を持たない（NOT color）
    code_to_color = {
        "R": "red",
        "O": "orange",
        "Y": "yellow",
        "G": "green",
        "B": "blue",
        "I": "indigo",
        "V": "purple",
    }
    m_not_col = re.search(r"([ROYGBIV])の色を持たない", phrase)
    if m_not_col and m_not_col.group(1) in code_to_color:
        children.append(
            {
                "logic": "NOT",
                "child": {"field": "color", "value": code_to_color[m_not_col.group(1)]},
            }
        )

    if not children:
        return None
    if len(children) == 1:
        return children[0]
    return {"logic": "AND", "children": children}


# =====================================================================
# 3. 発動条件（ConditionExpr: AND / OR）解析
# =====================================================================

def parse_condition(block: str) -> Optional[Dict[str, Any]]:
    conds: List[Dict[str, Any]] = []

    m_niji = re.search(r"(自分|相手)の(?:ニジエリア|にじエリア)(?:のカラーカード)?が(\d+)枚(以上|以下)", block)
    if m_niji:
        owner = "self" if m_niji.group(1) == "自分" else "opp"
        op = ">=" if m_niji.group(3) == "以上" else "<="
        conds.append(
            {
                "kind": "niji_area_count",
                "owner": owner,
                "op": op,
                "value": int(m_niji.group(2)),
            }
        )

    m_all_up = re.search(r"(自分|相手)のカラーカードがすべて表", block)
    if m_all_up:
        owner = "self" if m_all_up.group(1) == "自分" else "opp"
        conds.append({"kind": "all_colors_face_up", "owner": owner})

    m_log = re.search(r"(自分|相手)のログが(\d+)枚(以上|以下)", block)
    if m_log:
        owner = "self" if m_log.group(1) == "自分" else "opp"
        op = ">=" if m_log.group(3) == "以上" else "<="
        conds.append(
            {
                "kind": "log_count",
                "owner": owner,
                "op": op,
                "value": int(m_log.group(2)),
            }
        )

    m_hand = re.search(r"(自分|相手)の手札が(\d+)枚(以上|以下)", block)
    if m_hand:
        owner = "self" if m_hand.group(1) == "自分" else "opp"
        op = ">=" if m_hand.group(3) == "以上" else "<="
        conds.append(
            {
                "kind": "hand_count",
                "owner": owner,
                "op": op,
                "value": int(m_hand.group(2)),
            }
        )

    if not conds:
        return None
    if len(conds) == 1:
        return conds[0]
    return {"logic": "AND", "children": conds}


# =====================================================================
# 4. コスト（AbilityCost）解析
# =====================================================================

def parse_cost(block: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """
    「〜することで、」または「〜してもよい。こうした場合、」の前半をコストとして抽出し、
    (cost, 残りの効果本文) を返す。
    """
    if "カラーコールを中止" in block or "バトルを中止" in block or "攻撃を中止" in block:
        # 中止系は専用のパーサーで一括処理するためここでは切り出さない
        return None, block

    if "このカードの下に置くことで、" in block or "バトルによってログに置かれた時" in block:
        # チャージ系・バトル敗北系は専用パーサーで一括処理する
        return None, block

    m = re.search(r"(.+?)(?:することで、|してもよい。こうした場合、)(.+)", block, re.DOTALL)
    if not m:
        return None, block

    cost_part = m.group(1)
    rest_part = m.group(2)

    if "セットエリアのカード1枚を手札に戻" in cost_part:
        return {"kind": "return_set_to_hand"}, rest_part

    if "このカードを手札に戻" in cost_part:
        return {"kind": "return_self_to_hand"}, rest_part

    m_disc = re.search(r"自分の手札(\d+)枚をログに置", cost_part)
    if m_disc:
        return {"kind": "discard_hand", "count": int(m_disc.group(1))}, rest_part

    if "このカードをログに置" in cost_part:
        return {"kind": "send_self_to_log"}, rest_part

    m_mill = re.search(r"自分のデッキの上から(\d+)枚をログに置", cost_part)
    if m_mill:
        return {"kind": "mill_deck", "count": int(m_mill.group(1))}, rest_part

    if "をヨコに" in cost_part:
        filt = parse_card_filter_phrase(
            cost_part, default_owner="self", default_zone="field", default_type="liver"
        )
        return {"kind": "rest_field", "filter": filt}, rest_part

    # 未知のコスト形式は無理に削らずそのまま返す
    return None, block


def parse_cancel_block(
    block: str,
) -> Optional[Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]], bool]]:
    """
    中止系（「バトルを中止」「攻撃を中止」「カラーコールを中止」）を専用解析する。
    戻り値: (cost, actions, once_per_turn_override) or None
    """
    # (A) 「〇〇」以外の自分のライバーが攻撃された時、ヨコのこのカードをログに置いてもよい。こうした場合、このバトルを中止する。
    m_bat = re.search(
        r"「([^」]+)」以外の自分のライバーが攻撃された時、ヨコのこのカードをログに置いてもよい。こうした場合、このバトルを中止する",
        block,
    )
    if m_bat:
        return (
            {"kind": "send_self_to_log"},
            [
                {
                    "type": "cancel_battle",
                    "requireSelfHorizontal": True,
                    "triggerTargetFilter": {
                        "logic": "NOT",
                        "child": {"field": "name", "value": m_bat.group(1)},
                    },
                }
            ],
            False,
        )

    # (B) 各ターン中、このカードが初めて攻撃された時、このカード以外の自分のライバー1枚をログに置いてもよい。こうした場合、この攻撃を中止する。
    if "このカードが初めて攻撃された時" in block and "この攻撃を中止する" in block:
        return (
            {
                "kind": "send_field_to_log",
                "filter": {"field": "is_self", "value": False},
            },
            [
                {
                    "type": "cancel_attack",
                    "requireSelfHorizontal": False,
                    "triggerTargetFilter": {"field": "is_self", "value": True},
                }
            ],
            True,
        )

    # (C) 各ターン中、相手が初めてカラーコールした時、自分のヨコの「〇〇」のライバー1枚をログに置いてもよい。こうした場合、このカラーコールを中止する。
    m_cc_log = re.search(
        r"相手が初めてカラーコールした時、自分のヨコの「([^」]+)」のライバー1枚をログに置いてもよい。こうした場合、このカラーコールを中止する",
        block,
    )
    if m_cc_log:
        return (
            {
                "kind": "send_field_to_log",
                "filter": {
                    "logic": "AND",
                    "children": [
                        {"field": "orientation", "value": "horizontal"},
                        {"field": "name", "value": m_cc_log.group(1)},
                    ],
                },
            },
            [{"type": "cancel_color_call", "requireSelfHorizontal": False}],
            True,
        )

    # (D) 相手がカラーコールした時、このカードがヨコの場合、各ターン中1度だけ相手に自分の裏のカラーカード1枚を表にさせてもよい。こうした場合、このカラーコールを中止する。
    if "カラーコールした時" in block and "自分の裏のカラーカード1枚を表にさせてもよい" in block and "このカラーコールを中止する" in block:
        return (
            {"kind": "reveal_own_color", "count": 1},
            [{"type": "cancel_color_call", "requireSelfHorizontal": True}],
            True,
        )

    return None


def parse_continuous_and_special(body: str) -> Optional[Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]]:
    """
    常在オーバーライド（2枚分コスト・デッキでLvN扱い）、色宣言/自色一致カラー分岐、
    バトル敗北時（下に置く/復活）を解析する。
    """
    # (1) コスト2枚分（椎名唯華）
    m_cost2 = re.search(
        r"(.+?)を発動する際、フィールドのこのカードは(\d+)枚分のコストにできる",
        body,
    )
    if m_cost2:
        filt = parse_card_filter_phrase(m_cost2.group(1))
        act: Dict[str, Any] = {
            "type": "cost_value_override",
            "value": int(m_cost2.group(2)),
        }
        if filt:
            act["playingCardFilter"] = filt
        return None, [act]

    # (2) デッキでLvN扱い（舞元啓介）
    m_dlv = re.search(r"デッキのこのカードはLv(\d+)として扱う", body)
    if m_dlv:
        return None, [{"type": "deck_level_override", "level": int(m_dlv.group(1))}]

    # (3) 相手裏カラー1枚表 → 宣言色 or 自色一致で分岐（シェリン011 / 社築050）
    m_decl = re.search(
        r"色を1つ宣言し、相手の裏のカラーカード1枚を表にする。表にしたカードが宣言した色の場合、(.+)",
        body,
        re.DOTALL,
    )
    if m_decl:
        then_acts, _ = parse_actions(m_decl.group(1).strip())
        if then_acts:
            return None, [
                {
                    "type": "reveal_color_and_branch",
                    "target": "opp",
                    "matchMode": "declare_color",
                    "thenActions": then_acts,
                }
            ]

    m_self_col = re.search(
        r"相手の裏のカラーカード1枚を表にする。表にしたカードがこのカードの持つ色の場合、(.+)",
        body,
        re.DOTALL,
    )
    if m_self_col:
        after_txt = m_self_col.group(1).strip()
        # 「自分のデッキの上から2枚を見て、その中から1枚を手札に加え、残りをデッキの上に置く」にも対応
        m_top2 = re.search(
            r"自分のデッキの上から(\d+)枚を見て、その中から1枚を手札に加え、残りをデッキの(上|下)に置く",
            after_txt,
        )
        if m_top2:
            then_acts = [
                {
                    "type": "search_top_to_hand",
                    "count": int(m_top2.group(1)),
                    "upTo": False,
                }
            ]
        else:
            then_acts, _ = parse_actions(after_txt)
        if then_acts:
            return None, [
                {
                    "type": "reveal_color_and_branch",
                    "target": "opp",
                    "matchMode": "self_colors",
                    "thenActions": then_acts,
                }
            ]

    # (4) バトル敗北時：下に置く→3枚で発動（あくまのす / 笹木咲CH）
    m_bl_under = re.search(
        r"(.+?)がバトルによってログに置かれた時、そのライバーをこのカードの下に置く。その後、このカードの下のカードが(\d+)枚以上の場合、(.+?)、(.+)",
        body,
        re.DOTALL,
    )
    if m_bl_under:
        loser_filt = parse_card_filter_phrase(
            m_bl_under.group(1), default_owner="self", default_zone="field", default_type="liver"
        )
        threshold = int(m_bl_under.group(2))
        clear_clause = m_bl_under.group(3)
        reward_txt = m_bl_under.group(4).strip()
        then_acts, _ = parse_actions(reward_txt)
        if then_acts:
            is_log_clear = "ログに置き" in clear_clause
            include_self = "このカードを" in clear_clause
            dest = "stage" if include_self else "channel"
            act = {
                "type": "stack_lost_liver_under",
                "destination": dest,
                "opponentTurnOnly": "相手のターン中" in body,
                "threshold": threshold,
                "onReachClearTo": "log" if is_log_clear else "deck_bottom",
                "includeSelfOnClear": include_self,
                "thenActions": then_acts,
            }
            if loser_filt:
                act["loserFilter"] = loser_filt
            return None, [act]

    # (5) バトル敗北時：ステージ自身をログに置き、敗北ライバーをヨコ復活（学園の保健室）
    m_bl_rev = re.search(
        r"(.+?)がバトルによってログに置かれた時、このカードをログに置いてもよい。こうした場合、そのバトルによってログに置かれた自分のライバーを(ヨコで|タテで)?登場させる",
        body,
    )
    if m_bl_rev:
        loser_filt = parse_card_filter_phrase(
            m_bl_rev.group(1), default_owner="self", default_zone="field", default_type="liver"
        )
        act = {
            "type": "revive_lost_liver",
            "orientation": "horizontal" if m_bl_rev.group(2) == "ヨコで" else "vertical",
            "opponentTurnOnly": "相手のターン中" in body,
        }
        if loser_filt:
            act["loserFilter"] = loser_filt
        return {"kind": "send_self_to_log"}, [act]

    return None


def parse_deck_manipulation(body: str) -> Optional[Dict[str, Any]]:
    """
    デッキ上N枚の並び替え・振り分け（葉山舞鈴・社築049・魔使マオ112 等）を解析する。
    """
    # 葉山舞鈴: 自分のデッキの上から5枚を見て、好きな順番で並び替え、デッキの上か下に置く。
    m_reord = re.search(
        r"自分のデッキの上から(\d+)枚を見て、好きな順番で並び替え、デッキの(上か下|上|下)に置く",
        body,
    )
    if m_reord:
        pos_map = {"上か下": "top_or_bottom", "上": "top", "下": "bottom"}
        return {
            "type": "reorder_top_deck",
            "count": int(m_reord.group(1)),
            "position": pos_map[m_reord.group(2)],
        }

    # 社築049 / 魔使マオ112: 自分のデッキの上から3枚を見て、その中から1枚を手札に加え、1枚を(ログ|デッキの上|デッキの下)に置き、残りを(デッキの上|デッキの下|ログ)に置く。
    m_split = re.search(
        r"自分のデッキの上から(\d+)枚を見て、その中から(\d+)枚を手札に加え、1枚を(ログ|デッキの上|デッキの下)に置き、残りを(ログ|デッキの上|デッキの下)に置く",
        body,
    )
    if m_split:
        dest_map = {"ログ": "log", "デッキの上": "top", "デッキの下": "bottom"}
        return {
            "type": "split_top_deck",
            "count": int(m_split.group(1)),
            "handCount": int(m_split.group(2)),
            "secondDest": dest_map[m_split.group(3)],
            "restDest": dest_map[m_split.group(4)],
        }

    return None


def parse_conditional_instead_block(body: str) -> Optional[Dict[str, Any]]:
    """
    「（通常効果）。（条件）の場合、代わりに〜」の条件分岐（静凛・笹木咲Lv2・レン ゾット・ばぁっ！）を解析する。
    """
    # (1) ばぁっ！: 相手のLv5以下のライバー1枚をセットエリアに置く。すでに相手のセットエリアにカードがある場合、代わりにログに置く。
    m_set_or_log = re.search(
        r"(相手の[^。]+?ライバー[^。]*?)をセットエリアに置く。すでに相手のセットエリアにカードがある場合、代わりにログに置く",
        body,
    )
    if m_set_or_log:
        filt = parse_card_filter_phrase(
            m_set_or_log.group(1), default_owner="opp", default_zone="field", default_type="liver"
        )
        then_act: Dict[str, Any] = {"type": "send_to_log", "scope": "pick_one", "count": 1, "upTo": False}
        else_act: Dict[str, Any] = {"type": "send_to_set_area", "scope": "pick_one", "count": 1, "upTo": False}
        if filt:
            then_act["filter"] = filt
            else_act["filter"] = filt
        return {
            "type": "conditional_branch",
            "condition": {"kind": "has_set_card", "owner": "opp"},
            "thenActions": [then_act],
            "elseActions": [else_act],
        }

    # (2) ニジエリア枚数で強化（「代わりにLvN以下を選ぶ」「代わりにN枚までを選ぶ」「代わりにタテで登場させてもよい」）
    m_niji_alt = re.search(
        r"(.+?)。(自分|相手)の(?:ニジエリア|にじエリア)(?:のカラーカード)?が(\d+)枚(以上|以下)の場合、代わりに(.+)",
        body,
        re.DOTALL,
    )
    if not m_niji_alt:
        return None

    base_text = m_niji_alt.group(1).strip()
    owner = "self" if m_niji_alt.group(2) == "自分" else "opp"
    threshold = int(m_niji_alt.group(3))
    op = ">=" if m_niji_alt.group(4) == "以上" else "<="
    alt_text = m_niji_alt.group(5).strip()

    base_acts, _ = parse_actions(base_text)
    if not base_acts:
        return None

    cond = {"kind": "niji_area_count", "owner": owner, "op": op, "value": threshold}
    # 基本アクションをコピーして alt_text の差分を適用
    then_act_obj = json.loads(json.dumps(base_acts[0]))

    m_alt_lv = re.search(r"Lv(\d+)以下", alt_text)
    m_alt_cnt = re.search(r"(\d+)枚(まで)?", alt_text)
    if m_alt_lv and then_act_obj.get("type") == "summon_from_zone":
        new_lv = int(m_alt_lv.group(1))
        def replace_lv(node: Any) -> None:
            if isinstance(node, dict):
                if node.get("field") == "level":
                    node["value"] = new_lv
                for v in node.values():
                    replace_lv(v)
            elif isinstance(node, list):
                for item in node:
                    replace_lv(item)
        replace_lv(then_act_obj.get("filter"))
        return {
            "type": "conditional_branch",
            "condition": cond,
            "thenActions": [then_act_obj],
            "elseActions": base_acts,
        }
    if m_alt_cnt and then_act_obj.get("type") == "summon_from_zone":
        then_act_obj["count"] = int(m_alt_cnt.group(1))
        then_act_obj["upTo"] = bool(m_alt_cnt.group(2))
        return {
            "type": "conditional_branch",
            "condition": cond,
            "thenActions": [then_act_obj],
            "elseActions": base_acts,
        }
    if "タテで登場" in alt_text and then_act_obj.get("type") == "summon_from_zone":
        then_act_obj["orientation"] = "vertical"
        return {
            "type": "conditional_branch",
            "condition": cond,
            "thenActions": [then_act_obj],
            "elseActions": base_acts,
        }

    return None


def parse_stack_under_block(body: str) -> Optional[Dict[str, Any]]:
    """
    「このカードの下に置く」チャージ系（Rainy Day / 吸血鬼の夜 / リロードポイント等）を解析する。
    """
    m_deck = re.search(
        r"自分のデッキの上から(\d+)枚をこのカードの下に置く。その後、このカードの下のカードが(\d+)枚以上の場合、このカードとそれらを好きな順番でデッキの下に置き、(.+)",
        body,
        re.DOTALL,
    )
    if m_deck:
        then_acts, _ = parse_actions(m_deck.group(3).strip())
        if then_acts:
            return {
                "type": "stack_under_and_trigger",
                "source": "deck_top",
                "destination": "self",
                "count": int(m_deck.group(1)),
                "threshold": int(m_deck.group(2)),
                "onReachClearTo": "deck_bottom",
                "includeSelfOnClear": True,
                "thenActions": then_acts,
            }

    m_hand = re.search(
        r"自分の手札(\d+)枚をこのカードの下に置くことで、(.+?)。その後、このカードの下のカードが(\d+)枚以上の場合、このカードとそれらを好きな順番でデッキの下に置き、(.+)",
        body,
        re.DOTALL,
    )
    if m_hand:
        place_acts, _ = parse_actions(m_hand.group(2).strip())
        then_acts, _ = parse_actions(m_hand.group(4).strip())
        if then_acts:
            act: Dict[str, Any] = {
                "type": "stack_under_and_trigger",
                "source": "hand",
                "destination": "self",
                "count": int(m_hand.group(1)),
                "threshold": int(m_hand.group(3)),
                "onReachClearTo": "deck_bottom",
                "includeSelfOnClear": True,
                "thenActions": then_acts,
            }
            if place_acts:
                act["onPlaceActions"] = place_acts
            return act

    return None


def parse_reveal_branch(body: str) -> Optional[Tuple[str, Dict[str, Any]]]:
    """
    デッキ公開＆条件分岐（勝負師系の「すべて同じLv」「すべてLv3」「Lv3ではない」や、
    シャッフル1枚めくりイベント発動）を解析し、(前段テキスト, reveal_top_and_branch アクション) を返す。
    """
    # (1) デッキシャッフル→1枚ログ→条件イベント発動（椎名唯華CH / さくゆいCH）
    m_shuf = re.search(
        r"自分のデッキをシャッフルし、デッキの上から(\d+)枚をログに置く。そのカードが、?(.+?)イベントの場合、発動する。",
        body,
    )
    if m_shuf:
        filt = parse_card_filter_phrase(m_shuf.group(2), default_type="event")
        act: Dict[str, Any] = {
            "type": "reveal_top_and_branch",
            "count": int(m_shuf.group(1)),
            "shuffleBefore": True,
            "returnTo": "log",
            "check": "matches_filter",
            "thenActions": [{"type": "play_revealed_event"}],
        }
        if filt:
            act["checkFilter"] = filt
        prefix = body[: m_shuf.start()].strip()
        return prefix, act

    # (2) デッキ上からN枚公開→デッキの下→Lv条件分岐
    m_rev = re.search(
        r"自分のデッキの上から(\d+)枚を公開し、好きな順番でデッキの下に置く。(.+)",
        body,
        re.DOTALL,
    )
    if not m_rev:
        return None

    count = int(m_rev.group(1))
    after = m_rev.group(2).strip()
    prefix = body[: m_rev.start()].strip()

    check = ""
    check_val: Optional[int] = None
    cond_rest = ""

    m_same = re.match(r"(?:それらが|公開したカードが)すべて同じLv(?:だった)?の場合、(.+)", after, re.DOTALL)
    if not m_same:
        m_same = re.match(r"(?:それらが|公開したカードが)すべて同じLvだった場合、(.+)", after, re.DOTALL)
    if m_same:
        check = "all_same_level"
        cond_rest = m_same.group(1).strip()
    else:
        m_all_lv = re.match(r"それらがすべてLv(\d+)の場合、(.+)", after, re.DOTALL)
        if m_all_lv:
            check = "all_level_eq"
            check_val = int(m_all_lv.group(1))
            cond_rest = m_all_lv.group(2).strip()
        else:
            m_not_lv = re.match(r"その中にLv(\d+)ではないカードがある場合、(.+)", after, re.DOTALL)
            if m_not_lv:
                check = "any_not_level_eq"
                check_val = int(m_not_lv.group(1))
                cond_rest = m_not_lv.group(2).strip()

    if not check:
        return None

    # 「それ以外の場合、」で then / else に分割
    m_else = re.search(r"(.+?)それ以外の場合、(.+)", cond_rest, re.DOTALL)
    if m_else:
        then_text = m_else.group(1).strip()
        else_text = m_else.group(2).strip()
    else:
        then_text = cond_rest
        else_text = ""

    # 「このカードをログに置く」等の自身ログ送りにも対応
    def parse_branch_actions(txt: str) -> List[Dict[str, Any]]:
        if not txt:
            return []
        acts, _ = parse_actions(txt)
        if "このカードをログに置く" in txt and not any(a.get("type") == "send_to_log" for a in acts):
            acts.append(
                {
                    "type": "send_to_log",
                    "scope": "all",
                    "filter": {"field": "is_self", "value": True},
                }
            )
        return acts

    then_acts = parse_branch_actions(then_text)
    else_acts = parse_branch_actions(else_text)
    if not then_acts:
        return None

    act = {
        "type": "reveal_top_and_branch",
        "count": count,
        "returnTo": "bottom",
        "check": check,
        "thenActions": then_acts,
    }
    if check_val is not None:
        act["checkValue"] = check_val
    if else_acts:
        act["elseActions"] = else_acts
    return prefix, act


# =====================================================================
# 5. アクション（EffectAction[]）解析
# =====================================================================

def parse_actions(body: str) -> Tuple[List[Dict[str, Any]], bool]:
    """
    効果本文から EffectAction の配列を生成する。
    戻り値: (actions, is_fully_parsed_estimate)
    """
    actions: List[Dict[str, Any]] = []

    # デッキ上N枚の並び替え・振り分けを先に抽出
    deck_act = parse_deck_manipulation(body)
    if deck_act is not None:
        return [deck_act], True

    # 「〜の場合、代わりに〜」条件分岐を先に抽出
    cond_alt_act = parse_conditional_instead_block(body)
    if cond_alt_act is not None:
        return [cond_alt_act], True

    # チャージ系（このカードの下に置く→N枚以上で発動）を先に抽出
    stack_act = parse_stack_under_block(body)
    if stack_act is not None:
        return [stack_act], True

    # デッキ公開＆条件分岐（勝負師系 / シャッフル1枚めくり）を先に抽出
    rev_res = parse_reveal_branch(body)
    if rev_res is not None:
        prefix, rev_action = rev_res
        if prefix:
            pre_actions, _ = parse_actions(prefix)
            actions.extend(pre_actions)
        actions.append(rev_action)
        return actions, True

    # 複雑な動的計算・分岐がある場合は保守的に未完全扱いフラグを立てる
    has_complex = any(
        k in body
        for k in (
            "パワー分+",
            "すべて同じLv",
            "すべてLv3",
            "色を1つ宣言",
            "代わりに",
            "カラーコールを中止",
            "バトルを中止",
            "攻撃を中止",
            "として扱う",
            "このカードの下に置",
            "2枚分のコスト",
            "パワーの小さい",
        )
    )

    # (1) デッキの上からN枚見てサーチ / デッキ上N枚から登場 / デッキ全体からサーチ
    m_top_sum = re.search(
        r"自分のデッキの上から(\d+)枚を見て、その中から(.+?)(\d+)枚(まで)?を(ヨコで)?登場させ",
        body,
    )
    if m_top_sum:
        filt = parse_card_filter_phrase(
            m_top_sum.group(2), default_owner="self", default_zone="deck", default_type="liver"
        )
        act: Dict[str, Any] = {
            "type": "search_top_summon",
            "count": int(m_top_sum.group(1)),
            "orientation": "horizontal" if m_top_sum.group(5) else "vertical",
            "upTo": bool(m_top_sum.group(4)),
        }
        if filt:
            act["filter"] = filt
        actions.append(act)
    else:
        m_search = re.search(
            r"自分のデッキの上から(\d+)枚を見て、その中から(.+?)(?:1枚(まで)?|1枚)を公開し、手札に加え",
            body,
        )
        if m_search:
            count = int(m_search.group(1))
            filt = parse_card_filter_phrase(m_search.group(2))
            act = {
                "type": "search_top_to_hand",
                "count": count,
                "upTo": bool(m_search.group(3)),
            }
            if filt:
                act["filter"] = filt
            actions.append(act)
        else:
            m_deck_search = re.search(
                r"自分のデッキを見て、その中から(.+?)1枚(まで)?を公開し、手札に加え",
                body,
            )
            if m_deck_search:
                filt = parse_card_filter_phrase(m_deck_search.group(1))
                act = {
                    "type": "search_deck_to_hand",
                    "upTo": bool(m_deck_search.group(2)),
                }
                if filt:
                    act["filter"] = filt
                actions.append(act)

    # (2) 手札がN枚になるように引く / ドロー（カードをN枚引く / カードN枚を引く / N枚引く）
    m_draw_to = re.search(r"(自分|相手)の手札が(\d+)枚になるようにカードを引く", body)
    if m_draw_to:
        actions.append(
            {
                "type": "draw_to_hand_size",
                "target": "self" if m_draw_to.group(1) == "自分" else "opp",
                "handSize": int(m_draw_to.group(2)),
            }
        )
    else:
        for m_draw in re.finditer(r"(相手は)?(?:カード(?:を)?)?(\d+)枚(?:を)?引", body):
            target = "opp" if m_draw.group(1) else "self"
            actions.append({"type": "draw", "target": target, "count": int(m_draw.group(2))})

    # (3) デッキ上からログに置く（ミル）
    for m_mill in re.finditer(r"(自分|相手)のデッキの上から(\d+)枚をログに置", body):
        target = "self" if m_mill.group(1) == "自分" else "opp"
        actions.append({"type": "mill", "target": target, "count": int(m_mill.group(2))})

    # (4) カラーカードを表にする（単体 / 両者1枚ずつ）
    if "自分と相手は対戦相手のカラーカード1枚ずつを表にする" in body:
        actions.append({"type": "reveal_color", "target": "both", "count": 1, "upTo": False})
    else:
        for m_col in re.finditer(r"(自分|相手)のカラーカード(\d+)枚(まで)?を表にする", body):
            target = "self" if m_col.group(1) == "自分" else "opp"
            actions.append(
                {
                    "type": "reveal_color",
                    "target": target,
                    "count": int(m_col.group(2)),
                    "upTo": bool(m_col.group(3)),
                }
            )
        if "相手に自分のカラーカード1枚を表にさせる" in body:
            actions.append({"type": "reveal_color", "target": "self", "count": 1, "upTo": False})

    # (5) 条件付きパワー強化（「+3000。元々のパワーが7000以上の場合、代わりに+5000」）
    m_pw_cond = re.search(
        r"([^。]+?)1枚を選ぶ。このターン中、選んだカードのパワー([+-]\d+)。選んだカードの元々のパワーが(\d+)以上の場合、代わりに([+-]\d+)",
        body,
    )
    if m_pw_cond:
        has_complex = False
        filt = parse_card_filter_phrase(
            m_pw_cond.group(1), default_owner="self", default_zone="field", default_type="liver"
        )
        act = {
            "type": "power_mod_conditional",
            "amount": int(m_pw_cond.group(2)),
            "basePowerThreshold": int(m_pw_cond.group(3)),
            "altAmount": int(m_pw_cond.group(4)),
        }
        if filt:
            act["filter"] = filt
        actions.append(act)
    else:
        # 固定値パワー増減（「パワーを+3000」「パワー+2000」両対応）
        for m_pw in re.finditer(r"([^。、]*?)パワー(?:を)?([+-]\d+)", body):
            phrase = m_pw.group(1)
            amount = int(m_pw.group(2))
            if (not phrase.strip()) or ("このカード" in phrase and "以外" not in phrase) or ("このターン中" in phrase and "ライバー" not in phrase):
                actions.append({"type": "power_mod", "amount": amount, "scope": "self"})
            else:
                scope = "all" if ("すべて" in phrase or "全員" in phrase) else "pick_one"
                default_owner = "self" if amount > 0 else "opp"
                filt = parse_card_filter_phrase(
                    phrase,
                    default_owner=default_owner,
                    default_zone="field",
                    default_type="liver",
                )
                act = {"type": "power_mod", "amount": amount, "scope": scope, "count": 1, "upTo": False}
                if filt:
                    act["filter"] = filt
                actions.append(act)

    # (6) フリーズ（次の相手のスタートフェイズにタテにならない）
    m_frz = re.search(r"([^。、]+?)は、次の(?:相手の)?スタートフェイズにタテにならない", body)
    if m_frz:
        filt = parse_card_filter_phrase(
            m_frz.group(1), default_owner="opp", default_zone="field", default_type="liver"
        )
        act = {"type": "freeze", "scope": "pick_one"}
        if filt:
            act["filter"] = filt
        actions.append(act)

    # (7) 攻撃不可・カラーコール不可（両方の語順＋同時指定に対応）
    m_both_lock = re.search(
        r"(?:このターン中、)?([^。、]+?ライバー[^。、]*?)は、?攻撃とカラーコールができない",
        body,
    )
    if m_both_lock:
        phrase = m_both_lock.group(1)
        m_cnt = re.search(r"(\d+)枚(まで)?", phrase)
        filt = parse_card_filter_phrase(
            phrase, default_owner="opp", default_zone="field", default_type="liver"
        )
        for lock_type in ("cant_attack", "cant_color_call"):
            act = {
                "type": lock_type,
                "scope": "all" if "すべて" in phrase else "pick_one",
                "count": int(m_cnt.group(1)) if m_cnt else 1,
                "upTo": bool(m_cnt.group(2)) if m_cnt else False,
            }
            if filt:
                act["filter"] = filt
            actions.append(act)
    else:
        m_nocc = re.search(
            r"(?:このターン中、)?([^。、]+?ライバー[^。、]*?)は、(このターン中、?)?カラーコールできない",
            body,
        )
        if not m_nocc:
            m_nocc = re.search(
                r"このターン中、([^。、]+?ライバー[^。、]*?)はカラーコールできない",
                body,
            )
        if m_nocc:
            phrase = m_nocc.group(1)
            m_cnt = re.search(r"(\d+)枚(まで)?", phrase)
            filt = parse_card_filter_phrase(
                phrase, default_owner="opp", default_zone="field", default_type="liver"
            )
            act = {
                "type": "cant_color_call",
                "scope": "all" if "すべて" in phrase else "pick_one",
                "count": int(m_cnt.group(1)) if m_cnt else 1,
                "upTo": bool(m_cnt.group(2)) if m_cnt else False,
            }
            if filt:
                act["filter"] = filt
            actions.append(act)

    # (8) タテにする / ヨコにする
    m_stand = re.search(r"([^。、]+?)をタテにする", body)
    if m_stand:
        phrase = m_stand.group(1)
        scope = "all" if "すべて" in phrase else "pick_one"
        filt = parse_card_filter_phrase(
            phrase, default_owner="self", default_zone="field", default_type="liver"
        )
        act = {"type": "set_orientation", "orientation": "vertical", "scope": scope}
        if filt:
            act["filter"] = filt
        actions.append(act)

    m_rest = re.search(r"([^。、]+?)をヨコにする", body)
    if m_rest:
        phrase = m_rest.group(1)
        scope = "all" if "すべて" in phrase else "pick_one"
        filt = parse_card_filter_phrase(
            phrase, default_owner="opp", default_zone="field", default_type="liver"
        )
        act = {"type": "set_orientation", "orientation": "horizontal", "scope": scope}
        if filt:
            act["filter"] = filt
        actions.append(act)

    # (9) ライバーのログ送り除去（相手限定 / 両者すべて / 枚数指定＆「まで」対応）
    if re.search(r"^ライバーすべてをログに置く", body.strip()) or "。ライバーすべてをログに置く" in body:
        actions.append(
            {
                "type": "send_to_log",
                "scope": "all",
                "filter": {"field": "type", "value": "liver"},
            }
        )
    else:
        m_rem = re.search(r"(相手の[^。、]*?ライバー[^。、]*?)をログに置く", body)
        if m_rem:
            phrase = m_rem.group(1)
            scope = "all" if "すべて" in phrase else "pick_one"
            m_cnt = re.search(r"(\d+)枚(まで)?", phrase)
            filt = parse_card_filter_phrase(
                phrase, default_owner="opp", default_zone="field", default_type="liver"
            )
            act = {
                "type": "send_to_log",
                "scope": scope,
                "count": int(m_cnt.group(1)) if m_cnt else 1,
                "upTo": bool(m_cnt.group(2)) if m_cnt else False,
            }
            if filt:
                act["filter"] = filt
            actions.append(act)

    # (10) 場から手札に戻す（バウンス：「戻してもよい」＆枚数・まで対応）
    m_bnc = re.search(r"(相手の[^。、]*?ライバー[^。、]*?)を手札に戻(してもよい|す)", body)
    if m_bnc:
        phrase = m_bnc.group(1)
        scope = "all" if "すべて" in phrase else "pick_one"
        m_cnt = re.search(r"(\d+)枚(まで)?", phrase)
        filt = parse_card_filter_phrase(
            phrase, default_owner="opp", default_zone="field", default_type="liver"
        )
        act = {
            "type": "return_to_hand",
            "scope": scope,
            "count": int(m_cnt.group(1)) if m_cnt else 1,
            "upTo": (bool(m_cnt.group(2)) if m_cnt else False) or (m_bnc.group(2) == "してもよい"),
        }
        if filt:
            act["filter"] = filt
        actions.append(act)

    # (11) ステージ登場（手札 / ログ：「の」「から」両対応）
    m_stage = re.search(
        r"自分の(手札|ログ)(?:の|から)(.+?ステージ[^。]*?)を登場させ(てもよい|る)",
        body,
    )
    if m_stage:
        zone = "hand" if m_stage.group(1) == "手札" else "log"
        phrase = m_stage.group(2)
        filt = parse_card_filter_phrase(
            phrase, default_owner="self", default_zone=zone, default_type="stage"
        )
        act = {
            "type": "play_stage_from_zone",
            "zone": zone,
            "optional": m_stage.group(3) == "てもよい",
            "upTo": ("まで" in phrase) or (m_stage.group(3) == "てもよい"),
        }
        if filt:
            act["filter"] = filt
        actions.append(act)

    # (12) ゾーンからライバー登場（手札 / ログ / デッキ：「まで」「までを」対応）
    if not m_stage and not m_top_sum:
        m_sum = re.search(
            r"自分の(デッキ)を見て、その中から(.+?ライバー[^。]*?)(?:を選び、)?(?:までを|を)?(ヨコで)?登場させ(てもよい|る)",
            body,
        ) or re.search(
            r"自分の(手札|ログ|デッキ)[^。]*?(?:から|の)(.+?ライバー[^。]*?)(?:を選び、)?(?:までを|を)?(ヨコで)?登場させ(てもよい|る)",
            body,
        )
        if m_sum:
            zone_map = {"手札": "hand", "ログ": "log", "デッキ": "deck"}
            zone = zone_map[m_sum.group(1)]
            phrase = m_sum.group(2)
            filt = parse_card_filter_phrase(
                phrase, default_owner="self", default_zone=zone, default_type="liver"
            )
            act = {
                "type": "summon_from_zone",
                "zone": zone,
                "orientation": "horizontal" if m_sum.group(3) else "vertical",
                "optional": (m_sum.group(4) == "てもよい") or ("まで" in phrase),
                "upTo": ("まで" in phrase) or (m_sum.group(4) == "てもよい"),
            }
            if filt:
                act["filter"] = filt
            actions.append(act)

    # (13) ログからイベント発動
    m_ev = re.search(r"自分のログの(.+?イベント[^。]*?)を発動(してもよい|する)", body)
    if m_ev:
        filt = parse_card_filter_phrase(
            m_ev.group(1), default_owner="self", default_zone="log", default_type="event"
        )
        act = {"type": "play_event_from_log", "optional": m_ev.group(2) == "してもよい"}
        if filt:
            act["filter"] = filt
        actions.append(act)

    # (14) セットエリア操作（置く / 手札に戻す）
    if "デッキの上から3枚を見て、その中から1枚までをセットエリアに置" in body:
        actions.append({"type": "place_in_set_area", "zone": "deck_top", "count": 3, "optional": True})
    else:
        m_set = re.search(r"自分の(手札|ログ)の(.+?)をセットエリアに置(いてもよい|く)", body)
        if m_set:
            zone = "hand" if m_set.group(1) == "手札" else "log"
            filt = parse_card_filter_phrase(
                m_set.group(2), default_owner="self", default_zone=zone
            )
            act = {
                "type": "place_in_set_area",
                "zone": zone,
                "optional": m_set.group(3) == "いてもよい",
            }
            if filt:
                act["filter"] = filt
            actions.append(act)
    if "セットエリアのカード1枚を手札に戻す" in body:
        actions.append({"type": "return_set_to_hand"})

    # (15) ブロッカー発動不可 / すべての色を得る / 裏カラーへSPコール
    if "【ブロッカー】を発動できない" in body:
        actions.append({"type": "cant_block", "scope": "pick_one"})
    if "すべての色を得る" in body:
        scope = "self" if "このカードはすべての色を得る" in body else "pick_one"
        actions.append({"type": "grant_all_colors", "scope": scope})
    if "裏のカラーカードにSPコールする" in body:
        actions.append({"type": "sp_call_hidden"})

    # (16) ログから手札へ回収
    m_rec = re.search(r"自分のログの(.+?)を手札に加え(てもよい|る)", body)
    if m_rec:
        filt = parse_card_filter_phrase(
            m_rec.group(1), default_owner="self", default_zone="log"
        )
        act = {
            "type": "recycle_log_to_hand",
            "optional": m_rec.group(2) == "てもよい",
        }
        if filt:
            act["filter"] = filt
        actions.append(act)

    fully_parsed = len(actions) > 0 and not has_complex
    return actions, fully_parsed


def parse_card_abilities(text: str, card_type: str) -> Tuple[List[Dict[str, Any]], List[str]]:
    """
    カードのテキスト原文を ■ ブロック単位で解析し、(abilities[], 未解析ブロック文[]) を返す。
    """
    trimmed = (text or "").strip()
    if not trimmed:
        return [], []

    without_limit = re.sub(r"^【限定[：:][^】]+】\s*", "", trimmed).strip()
    if not without_limit:
        return [], []

    if "■" in without_limit:
        blocks = [b.strip() for b in without_limit.split("■") if b.strip()]
    else:
        blocks = [without_limit]

    # 「限定:...」のみのブロックはデッキ制限なので効果ブロックから除外
    blocks = [b for b in blocks if not re.match(r"^【?限定[：:][^】\n]+】?$", b)]

    abilities: List[Dict[str, Any]] = []
    unparsed: List[str] = []

    for idx, block in enumerate(blocks):
        timing = detect_timing(block, card_type)
        once_per_turn = any(
            k in block for k in ("【ターン1回】", "各ターン中、初めて", "ターン中、初めて")
        )
        keywords = detect_keywords(block)
        categories = detect_categories(block)

        # ブロッカー・SPコール単体ブロックはエンジン組み込み済みなので未解析扱いしない
        is_builtin_keyword_only = (
            ("blocker" in keywords and len(block) < 90)
            or ("sp_call" in keywords and "SPコールする" in block and len(block) < 90)
        )

        condition = parse_condition(block)
        cancel_res = parse_cancel_block(block)
        special_res = parse_continuous_and_special(block) if cancel_res is None else None
        if cancel_res is not None:
            cost, actions, cancel_opt = cancel_res
            if cancel_opt:
                once_per_turn = True
            fully_parsed = True
        elif special_res is not None:
            cost, actions = special_res
            fully_parsed = True
        else:
            cost, body = parse_cost(block)
            actions, fully_parsed = parse_actions(body)

        ab: Dict[str, Any] = {
            "id": f"ab{idx + 1}",
            "blockIndex": idx,
            "timing": timing,
            "oncePerTurn": once_per_turn,
            "keywords": keywords,
            "categories": categories,
        }
        if timing == "trigger":
            tcolors = parse_trigger_colors(block)
            if tcolors:
                ab["triggerColors"] = tcolors
        # 条件分岐アクション（conditional_branch）自体が条件を持つ場合はブロック直下の condition を重複させない
        if len(actions) == 1 and actions[0].get("type") == "conditional_branch":
            condition = None
        if condition:
            ab["condition"] = condition
        if cost:
            ab["cost"] = cost
        if actions and not is_builtin_keyword_only:
            ab["actions"] = actions

        abilities.append(ab)

        if not is_builtin_keyword_only and not fully_parsed:
            unparsed.append(block.replace("\n", " "))

    return abilities, unparsed


def process_file(path: Path, write: bool) -> Dict[str, Any]:
    items = json.loads(path.read_text(encoding="utf-8"))
    total_cards = 0
    vanilla_cards = 0
    total_blocks = 0
    auto_blocks = 0
    partial_or_unparsed: List[str] = []

    for rec in items:
        if not isinstance(rec, dict) or rec.get("deleted"):
            continue
        total_cards += 1
        text = str(rec.get("text") or "")
        card_type = str(rec.get("type") or "LIVER")
        abilities, unparsed = parse_card_abilities(text, card_type)
        rec["abilities"] = abilities

        if not abilities:
            vanilla_cards += 1
        else:
            total_blocks += len(abilities)
            auto_blocks += len(abilities) - len(unparsed)
            for u in unparsed:
                partial_or_unparsed.append(
                    f"[{rec.get('cardNumber')}] {rec.get('name')} ({card_type}): {u}"
                )

    if write:
        path.write_text(
            json.dumps(items, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    return {
        "file": path.name,
        "total_cards": total_cards,
        "vanilla_cards": vanilla_cards,
        "total_blocks": total_blocks,
        "auto_blocks": auto_blocks,
        "unparsed": partial_or_unparsed,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="カードテキストから宣言的エフェクトJSONを自動実装する"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="JSONファイルを書き換えずに解析レポートだけ確認する",
    )
    parser.add_argument(
        "--include-custom",
        action="store_true",
        help="data/cards/custom.json も解析対象に含める",
    )
    args = parser.parse_args()

    targets = sorted(OFFICIAL_DIR.glob("*.json")) if OFFICIAL_DIR.exists() else []
    if args.include_custom and CUSTOM_FILE.exists():
        targets.append(CUSTOM_FILE)

    if not targets:
        print("[エラー] 対象のカードJSONファイルが見つかりません。")
        return 1

    write = not args.dry_run
    mode_label = "書き込みモード" if write else "ドライラン（確認のみ）"
    print(f"=== カード効果自動実装パーサー ({mode_label}) ===")

    sum_cards = 0
    sum_vanilla = 0
    sum_blocks = 0
    sum_auto = 0
    all_unparsed: List[str] = []

    for path in targets:
        res = process_file(path, write=write)
        sum_cards += res["total_cards"]
        sum_vanilla += res["vanilla_cards"]
        sum_blocks += res["total_blocks"]
        sum_auto += res["auto_blocks"]
        all_unparsed.extend(res["unparsed"])
        rate = (
            (res["auto_blocks"] / res["total_blocks"] * 100.0)
            if res["total_blocks"] > 0
            else 100.0
        )
        print(
            f"  {res['file']:12s}: {res['total_cards']:3d}枚 "
            f"(バニラ {res['vanilla_cards']:2d}) / 効果ブロック {res['auto_blocks']:3d}/{res['total_blocks']:3d} 自動実装 ({rate:5.1f}%)"
        )

    total_rate = (sum_auto / sum_blocks * 100.0) if sum_blocks > 0 else 100.0
    print("--------------------------------------------------------")
    print(
        f"合計: {sum_cards}枚 (バニラ {sum_vanilla}枚) / "
        f"効果ブロック {sum_auto}/{sum_blocks} 自動実装 ({total_rate:.1f}%)"
    )
    print(f"要手動確認（複雑・未対応パターン）: {len(all_unparsed)} ブロック")

    REPORT_FILE.parent.mkdir(parents=True, exist_ok=True)
    report_lines = [
        f"カード効果自動解析レポート ({mode_label})",
        f"合計: {sum_cards}枚 / 効果ブロック {sum_auto}/{sum_blocks} 自動実装 ({total_rate:.1f}%)",
        f"要手動確認: {len(all_unparsed)} ブロック",
        "=" * 72,
        *all_unparsed,
    ]
    REPORT_FILE.write_text("\n".join(report_lines) + "\n", encoding="utf-8")
    print(f"詳細レポートを保存しました: {REPORT_FILE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
