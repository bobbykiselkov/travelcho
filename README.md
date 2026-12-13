# Trip Visualizer

Click the map to build a trip, pick how you travel between stops, then watch the route animate.

- `client/`: React + Vite + MapLibre GL (OpenStreetMap vector tiles from OpenFreeMap, restyled in `src/lib/mapStyle.ts`), UI built with shadcn/ui (Tailwind v4, Radix). Add components with `pnpm dlx shadcn@latest add <name>` from `client/`
- `server/`: Fastify API for routing and place names

## Run

```sh
pnpm install
pnpm dev        # client on http://localhost:5173, API on :3001 (proxied at /api)
```

Production: `pnpm build && pnpm start` (the server also serves `client/dist`).

## How routes are drawn

| Mode | Geometry |
| --- | --- |
| Car, Bus | Road network via OSRM (`routed-car`) |
| Bike | OSRM `routed-bike` |
| Walk | OSRM `routed-foot` |
| Plane | Great-circle arc |
| Train, Boat | Smooth curve (no public rail/sea router) |

If road routing fails (for example, across an ocean), the leg falls back to a straight line, marked "direct" in the sidebar.

## API

- `POST /api/route` `{ from: [lat,lng], to: [lat,lng], mode }` → `{ coordinates, distanceKm, source }`
- `GET /api/geocode/reverse?lat=&lng=` → `{ name }`

Both use public OSM services (`routing.openstreetmap.de`, `nominatim.openstreetmap.org`). Results are cached and Nominatim calls are limited to 1 per second, as its usage policy requires. For heavier use, point `OSRM_BASE` / `NOMINATIM_BASE` at your own instances.

Train legs follow real railway tracks via [OpenRailRouting](https://github.com/geofabrik/OpenRailRouting) (Geofabrik's GraphHopper on OSM rail data). When a stop is too far from the tracks, the server moves it to one of the three nearest mainline stations (found through Nominatim) and tries again. The public `routing.openrailrouting.org` instance is marked experimental, so for anything serious set `RAIL_ROUTING_BASE` to your own instance. `RAIL_ROUTING_PROFILE` (default `tgv_all`) picks the track profile.
