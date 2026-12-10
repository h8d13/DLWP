"""Everything we read per player, declared once.

Each Field gives the key the browser sees (p.<key>), the CCitadelPlayerController column(s) it comes
from, and how to decode them. The live SQL, the player dict and the stats history are all built from
PLAYER_FIELDS, so adding a stat is one line here; it then shows up in the browser as p.<key>.
history=True also records it every HISTORY_STEP_S game seconds for charts (S.history rows in the
browser: row.players[entity].<key>).

Columns: see `GET /v1/matches/demo/schema?match_id=...` and NOTES.md. Most per-player stats live under
m_PlayerDataGlobal__*. Column names are case sensitive.
"""

from .config import STEAM64_BASE
from .deadlock_api import u32, num

G = "m_PlayerDataGlobal__"  # prefix of most per-player stats


class Field:
    def __init__(self, key, columns, parse, history=False, decoder=None):
        self.key = key
        self.columns = columns      # {sql alias: column name}
        self.parse = parse          # row dict -> value
        self.history = history
        self.decoder = decoder      # name of the decoder, for the browser's copy (public/core/direct.js)


def flag(v):
    return bool(v)


def raw(v):
    return v


def text(v):
    return v or ""


def stat(key, column, conv=num, history=False):
    """One column, one value. conv: num (default), flag, u32, text or raw."""
    return Field(key, {key: column}, lambda r: conv(r.get(key)), history, decoder=conv.__name__)


def derived(key, columns, fn, history=False):
    """Several columns combined by fn(row). The browser has a copy of each fn, by name."""
    return Field(key, columns, fn, history, decoder=fn.__name__.lstrip("_"))


def _account_id(r):
    steam = r.get("steam_id") or 0  # SteamID64 -> 32-bit account id
    return steam - STEAM64_BASE if steam > STEAM64_BASE else steam


def _items(r):
    return [i for i in (u32(x) for x in (r.get("upgrades") or [])) if i]


def _abilities(r):
    out = []
    for aid, info in zip(r.get("ability_ids") or [], r.get("ability_info") or []):
        iid = u32(aid)
        if iid:
            # upgrade bits: 1 = unlocked, 3/7/15 = 1/2/3 points spent
            bits = (u32(info) or 0) >> 16
            out.append({"id": iid, "unlocked": bits > 0, "upgrades": max(0, bin(bits).count("1") - 1)})
    return out


# stat types (m_eValType) that golden statue buffs raise; public/core/statues.js turns these into a count
STATUE_STAT_TYPES = {20, 33, 36, 46, 65, 70, 96, 104, 135, 138, 170}


def _statbuffs(r):
    out, seen = [], set()
    for src, typ, val in zip(r.get("sb_src") or [], r.get("sb_type") or [], r.get("sb_val") or []):
        sid, t = u32(src), u32(typ)
        if sid in seen or t not in STATUE_STAT_TYPES or not isinstance(val, (int, float)) or val <= 0:
            continue
        seen.add(sid)  # one entry per source; ability range lists two stats under one source
        out.append([sid, t, round(val, 4)])
    return out


def _stacks(r):
    stacks = {}
    for sid, val in zip(r.get("stack_ids") or [], r.get("stack_values") or []):
        iid = u32(sid)
        if iid:
            stacks[str(iid)] = val  # str key: becomes a JSON object key anyway
    return stacks


PLAYER_FIELDS = [
    stat("name", "m_iszPlayerName", text),
    derived("account_id", {"steam_id": "m_steamID"}, _account_id),
    stat("team", "m_iTeamNum", raw),
    stat("slot", "m_unLobbyPlayerSlot", u32),
    stat("hero_id", G + "m_nHeroID"),
    stat("level", G + "m_iLevel"),
    stat("kills", G + "m_iPlayerKills", history=True),
    stat("deaths", G + "m_iDeaths", history=True),
    stat("assists", G + "m_iPlayerAssists", history=True),
    stat("net_worth", G + "m_iGoldNetWorth", history=True),
    stat("gold", G + "m_iGold", history=True),              # unspent souls
    stat("last_hits", G + "m_iLastHits", history=True),
    stat("denies", G + "m_iDenies"),
    stat("hero_damage", G + "m_iHeroDamage", history=True),
    stat("hero_healing", G + "m_iHeroHealing", history=True),
    stat("obj_damage", G + "m_iObjectiveDamage", history=True),
    stat("health", G + "m_iHealth"),
    stat("health_max", G + "m_iHealthMax"),
    stat("streak", G + "m_iKillStreak"),
    stat("alive", G + "m_bAlive", flag),
    stat("respawn_time", G + "m_flRespawnTime"),           # server time (seconds)
    stat("ult_trained", G + "m_bUltimateTrained", flag),
    stat("ult_cd_start", G + "m_flUltimateCooldownStart"),
    stat("ult_cd_end", G + "m_flUltimateCooldownEnd"),
    derived("items", {"upgrades": G + "m_vecUpgrades"}, _items),
    derived("abilities", {"ability_ids": G + "m_vecAbilityUpgradeState__m_ItemID",
                          "ability_info": G + "m_vecAbilityUpgradeState__m_nUpgradeInfo"}, _abilities),
    derived("stacks", {"stack_ids": G + "m_vecBonusCounterAbilities",
                       "stack_values": G + "m_vecBonusCounterValues"}, _stacks),
    derived("statbuffs", {"sb_src": G + "m_vecStatViewerModifierValues__m_SourceModifierID",
                          "sb_type": G + "m_vecStatViewerModifierValues__m_eValType",
                          "sb_val": G + "m_vecStatViewerModifierValues__m_flValue"}, _statbuffs),
]

HISTORY_KEYS = [f.key for f in PLAYER_FIELDS if f.history]


def players_sql():
    # CCitadelPlayerController emits a row every tick (64/s per player). Do NOT filter in SQL: on the
    # live endpoint any WHERE makes rows buffer for minutes. LiveQuery thins rows instead (min_ticks).
    # `tick` is the demo tick; m_nTickBase is the server tick (server time = m_nTickBase / 64).
    cols = {}
    for f in PLAYER_FIELDS:
        cols.update(f.columns)
    select = ",\n ".join(f'"{c}" AS {alias}' for alias, c in cols.items())
    return f'SELECT tick, entity_index, "m_nTickBase" AS tick_base,\n {select}\nFROM CCitadelPlayerController'


def parse_player(r):
    p = {"entity": r.get("entity_index")}
    for f in PLAYER_FIELDS:
        p[f.key] = f.parse(r)
    return p


def history_values(p):
    return [p[k] for k in HISTORY_KEYS]
