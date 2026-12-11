# Operator

## Running it

Needs Python 3.14+ (standard library only).

```sh
python3 server.py                 # http://127.0.0.1:8000
python3 server.py --host 0.0.0.0 --port 8000
```

Finding a match's broadcast goes through deadlock-api's spectate endpoint: 6 new matches per hour per IP
without a key. Set `DEADLOCK_API_KEY` for more.

## Registering matches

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

## Delay

Stats are held back 25 s by default. To line them up with a delayed stream, change that: every match with `--delay 120`
(or `DLWP_DELAY=120`; `0` turns it off), or one match, while it runs:

```sh
curl -X POST http://127.0.0.1:8000/api/rooms/<match_id>/delay \
  -H "Authorization: Bearer $DLWP_ADMIN_TOKEN" -d '{"delay": 120}'
```

`"delay"` can also go in the broadcast registration body. The delay is applied on the server, so viewers
cannot see past it, and changing it takes effect at once (shorter: the held rows catch up; longer: the stats
pause until they are that far behind). The page shows it next to the status.

## Saved state

Each match's state is saved to `data/matches/<match_id>.json` every 10 s and when it ends. After a restart,
followed matches resume where they were, and finished ones are served from their file.

## Container

With `podman`/`docker` (the volume keeps the saved matches):

```sh
podman build -t dlwp .
podman run --rm -p 8000:8000 -v dlwp-data:/app/data -e DLWP_ADMIN_TOKEN=... dlwp
```
