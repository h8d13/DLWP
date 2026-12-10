"""Feed events, worked out by comparing two consecutive rows of one player.

Each detector takes (before, after) player dicts and yields (type, extra fields). To add an event,
write a detector and add it to DETECTORS, then give it a line in EVENTS in public/panels/feed.js.
"""


def purchases(a, b):
    old, new = set(a["items"]), set(b["items"])
    for i in b["items"]:
        if i not in old:
            yield "buy", {"item": i}
    for i in a["items"]:
        if i not in new:
            yield "sell", {"item": i}


DETECTORS = [purchases]


def detect(a, b):
    for d in DETECTORS:
        yield from d(a, b)
