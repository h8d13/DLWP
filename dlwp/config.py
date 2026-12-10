"""Settings and constants shared by the whole server."""

import os

API = "https://api.deadlock-api.com"
API_KEY = os.environ.get("DEADLOCK_API_KEY", "").strip()
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC = os.path.join(ROOT, "public")

TICK_RATE = 64                  # Deadlock server ticks per second
STEAM64_BASE = 76561197960265728
IDLE_STOP_S = 300               # stop upstream streams after 5 min without viewers
PUSH_INTERVAL_S = 1.0           # max match-state push rate to browsers
HISTORY_STEP_S = 10             # stats history resolution, in game seconds
MAX_EVENTS = 300                # event feed length kept per match

# Map geometry. Position = (cell - 64) * 512 + offset (checked on a live match: bases sit near
# y = +-10000, inside the minimap radius).
CELL_UNITS = 512
CELL_CENTER = 64
MAP_RADIUS = 10752     # /v1/assets/map "radius": world units from the centre to the minimap edge
HEAT_GRID = 64         # heatmap resolution (cells per side)

TEAMS = (2, 3)
TEAM_NAMES = {2: "Amber", 3: "Sapphire"}
