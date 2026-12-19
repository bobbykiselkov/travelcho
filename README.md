<div align="center">

# travelcho

**Plan a trip on a globe, then watch it come to life.**

Click the map or search for a place to add stops, pick how you travel each leg,
and play the route back as an animated story, or export it as a video to share.

![A trip from Lisbon to Palma in the Travelcho planner](docs/screenshots/planner.jpg)

</div>

## Features

- **Build a trip on a globe.** Click the map or search for a place. Drag stops to reorder them, and give each one a day, a note and photos.
- **Seven ways to travel.** Car, bus, bike, walk, train, boat and plane. Each leg follows real roads, railways or shipping lanes and shows a distance and a rough travel time.
- **Play it back as a story.** A vehicle travels each leg while the camera follows or keeps the whole trip in view. At stops with a note or photos it pauses on a card.
- **Make a video.** Record the playback as MP4 (WebM in Firefox) at 1080p and up to 60 fps, in portrait 9:16 for Stories and Reels, landscape 16:9 or square 1:1. It's made in the browser; nothing is uploaded.
- **Share and keep trips.** Share a trip as a link (it stays in the URL, no account or server storage), keep several trips, and import or export them as JSON or CSV.
- **Light and dark.** Including the map.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/playback.jpg" alt="Playback zoomed in on Porto with its stop card"></td>
    <td width="50%"><img src="docs/screenshots/planner-dark.jpg" alt="The planner in dark mode"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Playback</b>: the train pulls into Porto and its card opens</sub></td>
    <td align="center"><sub><b>Dark mode</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/video-dialog.jpg" alt="The Make a video dialog with portrait, landscape and square shapes"></td>
    <td width="50%"><img src="docs/screenshots/video-preparing.jpg" alt="The Preparing your video screen: a vehicle orbiting a small globe above a progress bar"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Make a video</b>: pick a shape</sub></td>
    <td align="center"><sub><b>Preparing your video</b>, with a little vehicle going round the globe</sub></td>
  </tr>
</table>

## Run it

Needs Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev        # client on http://localhost:5173, API on :3001 (proxied at /api)
```

Production: `pnpm build && pnpm start`. The server also serves `client/dist`.

## How it's built

A pnpm monorepo:

| Package | Stack |
| --- | --- |
| `client/` | React 19, Vite, MapLibre GL (OpenStreetMap vector tiles from [OpenFreeMap](https://openfreemap.org), restyled in `src/lib/mapStyle.ts`), Tailwind v4 and shadcn/ui. Add components with `pnpm dlx shadcn@latest add <name>` from `client/`. |
| `server/` | Fastify API for routing, place search and place names. |

Trips are saved in the browser (localStorage); photos stay on the device (IndexedDB) and are never part of a share link.

### How each mode is routed

| Mode | Route |
| --- | --- |
| Car, Bus | Road network via OSRM (`routed-car`), ferry crossings included |
| Bike | OSRM `routed-bike` |
| Walk | OSRM `routed-foot` |
| Train | Real railway tracks via [OpenRailRouting](https://github.com/geofabrik/OpenRailRouting) |
| Boat | Shipping lanes via [searoute-ts](https://www.npmjs.com/package/searoute-ts) on the Eurostat maritime network |
| Plane | Great-circle arc |

When a leg can't be routed, it falls back to a smooth curve or a straight line, and the sidebar says why.

For trains, a stop that is too far from the tracks is moved to one of the nearest mainline stations (found through Nominatim) and the route is tried again.

### API

- `POST /api/route` `{ from: [lat,lng], to: [lat,lng], mode }` → `{ coordinates, distanceKm, source, durationMin, durationEstimated, note? }`
- `GET /api/geocode/search?q=&lat=&lng=` → `{ results }`: place search with [Photon](https://photon.komoot.io), falling back to Open-Meteo's geocoder when Photon is down
- `GET /api/geocode/reverse?lat=&lng=` → `{ name }`
- `GET /api/health` → `{ ok: true }`

Everything runs on public OpenStreetMap-based services. Results are cached, and Nominatim calls are limited to one per second, as its usage policy requires.

### Configuration

| Variable | Default | |
| --- | --- | --- |
| `OSRM_BASE` | `https://routing.openstreetmap.de` | Road, bike and walking routes |
| `RAIL_ROUTING_BASE` | `https://routing.openrailrouting.org` | Train routes. The public instance is marked experimental; use your own for anything serious. |
| `RAIL_ROUTING_PROFILE` | `tgv_all` | Track profile for trains |
| `NOMINATIM_BASE` | `https://nominatim.openstreetmap.org` | Place names and station lookup |
| `PHOTON_BASE` | `https://photon.komoot.io` | Place search |
| `OPEN_METEO_GEOCODE_BASE` | `https://geocoding-api.open-meteo.com` | Search fallback |
| `PORT` / `HOST` | `3001` / `127.0.0.1` | Server address |
| `LOG_LEVEL` | `info` | Fastify log level |

For heavier use, point the routing and geocoding variables at your own instances.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors · tiles by [OpenFreeMap](https://openfreemap.org) / OpenMapTiles · terrain from Mapzen via AWS.
