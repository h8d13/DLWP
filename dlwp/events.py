"""Feed events, worked out by comparing two consecutive rows of one player.

Each detector takes (before, after) player dicts and yields (type, extra fields). To add an event,
write a detector and add it to DETECTORS, then give it a line in EVENTS in public/panels/feed.js.
"""


def kills(a, b):
    if b["kills"] > a["kills"]:
        yield "kill", {"n": b["kills"] - a["kills"], "streak": b["streak"]}


def deaths(a, b):
    if b["deaths"] > a["deaths"]:
        yield "death", {}


def purchases(a, b):
    old, new = set(a["items"]), set(b["items"])
    for i in b["items"]:
        if i not in old:
            yield "buy", {"item": i}
    for i in a["items"]:
        if i not in new:
            yield "sell", {"item": i}


def ultimate(a, b):
    if b["ult_cd_start"] > a["ult_cd_start"] + 1 and b["ult_cd_end"] > b["ult_cd_start"]:
        yield "ult", {}


def rejuvenator(a, b):
    if b["rejuv"] and not a["rejuv"]:
        yield "rejuv", {}


DETECTORS = [kills, deaths, purchases, ultimate, rejuvenator]


def detect(a, b):
    for d in DETECTORS:
        yield from d(a, b)
