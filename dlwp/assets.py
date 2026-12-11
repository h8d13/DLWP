"""Hero, item and map assets from deadlock-api, trimmed to what the page needs and cached."""

import html
import json
import re
import threading
import time
import traceback

from .config import MAP_RADIUS
from .deadlock_api import http_json

ASSETS = {"data": None, "at": 0}
ASSETS_LOCK = threading.Lock()
ASSETS_TTL_S = 6 * 3600


def _first(d, *keys):
    for k in keys:
        if d.get(k):
            return d[k]
    return None


TAG_RE = re.compile(r"<svg.*?</svg>|<[^>]+>", re.DOTALL)
VAR_RE = re.compile(r"\{s:(\w+)\}")


def prop_text(p):
    v = str(p.get("value", "")).strip()
    post = p.get("postfix") or ""
    if post and v.endswith(post):  # some values already carry their unit
        post = ""
    return f'{p.get("prefix") or ""}{v}{post}'.replace("{s:sign}", "+" if not v.startswith("-") else "")


def clean_desc(text, props):
    """In-game description markup -> plain text with property values filled in."""
    if not text or not isinstance(text, str):
        return ""
    text = re.sub(r"<br\s*/?>", "\n", text)
    text = TAG_RE.sub("", text)
    text = VAR_RE.sub(lambda m: prop_text(props.get(m.group(1), {})) if m.group(1) in props else "", text)
    text = html.unescape(text)
    return "\n".join(re.sub(r"[ \t]+", " ", ln).strip() for ln in text.splitlines() if ln.strip())[:600]


def shown(p):
    v = str(p.get("value", "")).strip()
    return p.get("label") and v not in ("", "0", "0.0", str(p.get("disable_value", "\0")))


def item_stats(it):
    props = it.get("properties") or {}
    names = []
    for sec in it.get("tooltip_sections") or []:
        for attr in sec.get("section_attributes") or []:
            for n in (attr.get("elevated_properties") or []) + (attr.get("properties") or []):
                if n not in names:
                    names.append(n)
    if not names:  # abilities: the labelled, non-zero properties
        names = list(props)
    out = []
    for n in names:
        p = props.get(n) or {}
        if shown(p):
            out.append([p["label"], prop_text(p)])
    return out[:10]


def ability_tiers(it):
    props = it.get("properties") or {}
    tiers = []
    for up in it.get("upgrades") or []:
        parts = []
        for pu in up.get("property_upgrades") or []:
            label = (props.get(pu.get("name")) or {}).get("label")
            bonus = pu.get("bonus")
            if not label or bonus in (0, 0.0, "0", "-0", None):
                continue
            b = str(bonus)
            parts.append(f'{label} {"" if b.startswith("-") else "+"}{b}')
        tiers.append(", ".join(parts[:3]))
    return tiers


def build_assets():
    """Trim the ~7 MB assets API payload down to what the overlay needs."""
    heroes = {}
    for h in http_json("/v1/assets/heroes", timeout=60):
        img = h.get("images") or {}
        heroes[h["id"]] = {"name": h.get("name"),
                           "icon": _first(img, "icon_image_small_webp", "icon_image_small"),
                           "card": _first(img, "icon_hero_card_webp", "icon_hero_card"),
                           "critical": _first(img, "hero_card_critical_webp", "hero_card_critical"),
                           "gloat": _first(img, "hero_card_gloat_webp", "hero_card_gloat"),
                           "minimap": _first(img, "minimap_image_webp", "minimap_image")}
    items, by_class, components = {}, {}, {}
    for it in http_json("/v1/assets/items", timeout=90):
        t = it.get("type")
        if t not in ("upgrade", "ability"):
            continue
        by_class[it.get("class_name")] = it["id"]
        components[it["id"]] = it.get("component_items") or []
        props = it.get("properties") or {}
        desc = it.get("description") or {}
        if isinstance(desc, str):
            desc = {"desc": desc}
        text = "\n".join(filter(None, (clean_desc(desc.get(k), props) for k in ("desc", "active", "passive"))))
        items[it["id"]] = {
            "name": it.get("name"), "type": t,
            "desc": text, "stats": item_stats(it),
            "tiers": ability_tiers(it) if t == "ability" else None,
            "slot": it.get("item_slot_type"), "tier": it.get("item_tier"), "cost": it.get("cost"),
            "active": it.get("is_active_item"), "ability_type": it.get("ability_type"),
            "shop": bool(it.get("shopable")) and not it.get("disabled"),  # sold in the shop right now
            "image": _first(it, "shop_image_small_webp", "shop_image_small", "image_webp", "image",
                            "shop_image_webp", "shop_image"),
        }
    for iid, names in components.items():  # buying an item consumes these: the feed shows an upgrade, not a sale
        items[iid]["components"] = [by_class[n] for n in names if n in by_class]
    try:
        m = http_json("/v1/assets/map", timeout=30)
        img = m.get("images") or {}
        game_map = {"radius": m.get("radius") or MAP_RADIUS,
                    "image": _first(img, "mid", "minimap", "plain"), "frame": img.get("frame"),
                    "objectives": m.get("objective_positions") or {}}
    except Exception:
        traceback.print_exc()
        game_map = None
    return {"heroes": heroes, "items": items, "map": game_map, "icons": _category_icons()}


# the game's own icons for the item categories and souls, by file name in /v1/assets/icons
CATEGORY_ICONS = {"weapon": "citadel_build_tag_weapon.svg", "vitality": "citadel_build_tag_vitality.svg",
                  "spirit": "citadel_build_tag_spirit.svg", "souls": "hud/icons/icon_soul.svg"}


def _category_icons():
    urls = []

    def walk(x):
        if isinstance(x, dict):
            for v in x.values():
                walk(v)
        elif isinstance(x, str) and x.startswith("http"):
            urls.append(x)
    try:
        walk(http_json("/v1/assets/icons", timeout=30))
    except Exception:
        traceback.print_exc()
    return {key: next((u for u in urls if u.endswith("/" + name)), None) for key, name in CATEGORY_ICONS.items()}


def get_assets():
    with ASSETS_LOCK:
        if ASSETS["data"] is None or time.time() - ASSETS["at"] > ASSETS_TTL_S:
            try:
                data = build_assets()
                ASSETS["data"] = json.dumps(data, separators=(",", ":")).encode()
                ASSETS["at"] = time.time()
            except Exception:
                traceback.print_exc()
                if ASSETS["data"] is None:
                    raise
        return ASSETS["data"]
