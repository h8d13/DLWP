# DLWP

A Deadlock Watch Party site made for DLNS [hackathon](https://hackathon.dlns.gg/)

Uses the unofficial [API](https://api.deadlock-api.com/docs). Some assets from [Wiki](https://deadlock.wiki).

> Zero dependencies beyond a Python interpreter.

## Main features are:

1. Hover heroes for their live items, ability stacks, level, etc

(Similar to a private Twitch extension, not [open-source](https://github.com/victorblino/deadlock-match-overlay/issues/3))

2. Extensive live statistics

What are the numbers, mason? LOOK AT THIS GRAAAAPH!

<img width="1250" height="830" alt="meme" src="https://github.com/user-attachments/assets/8d03f4c1-a076-4b21-8664-33bfa870164d" />

## Why ?

While watching DLNS, I often noticed that they had to make new UI items for display.

But this is quite limited in terms of how interactive it is for the end-consumer.

This projects aims to "democratize" what stats people want to see during a game.

> DLNS operators could then simply serve this per scheduled match using matchID (already `!id` exists).
> Perhaps `!stats` :)

## Running it

Needs Python 3.14+ (standard library only).

```sh
python3 server.py                 # http://127.0.0.1:8000
python3 server.py --host 0.0.0.0 --port 8000
```

Finding a match's broadcast goes through deadlock-api's spectate endpoint: 6 new matches per hour per IP
without a key. Set `DEADLOCK_API_KEY` for more.

```sh
python3 server.py --broadcast <match_id>=http://dist1-ord1.steamcontent.com/tv/<match_id>_<token>
```

A match given a broadcast URL is followed from then until it ends, with or without viewers, and listed under
"Currently playing" on the home page. A running server takes them over HTTP too, once `DLWP_ADMIN_TOKEN` is set:

```sh
curl -X POST http://127.0.0.1:8000/api/rooms/<match_id>/broadcast \
  -H "Authorization: Bearer $DLWP_ADMIN_TOKEN" \
  -d '{"url": "http://dist1-ord1.steamcontent.com/tv/<match_id>_<token>"}'
```

Each match's state is saved to `data/matches/<match_id>.json` every 10 s and when it ends. After a restart,
followed matches resume where they were, and finished ones are served from their file.

Or with `podman`/`docker` (the volume keeps the saved matches):

```sh
podman build -t dlwp .
podman run --rm -p 8000:8000 -v dlwp-data:/app/data -e DLWP_ADMIN_TOKEN=... dlwp
```

---

If you can't be fucked, there is a deployed version [here](https://h8d13.github.io/DLWP/) on github.

That's it folks.

---

