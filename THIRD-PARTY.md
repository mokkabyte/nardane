# Third-party components

Nardane itself contains no code, pictures or fonts from third parties. It uses the following services and programs.

## Loaded by the browser, only when somebody opens the map

| What | Version | From | Licence |
|---|---|---|---|
| [Leaflet](https://leafletjs.com) (map library) | 1.9.4 | unpkg.com, not part of this repository | BSD-2-Clause, © 2010–2023 Volodymyr Agafonkin, © 2010–2011 CloudMade |
| Map images | – | tile.openstreetmap.org, or the service in `FT_TILE_URL` | Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Open Database License (ODbL) |
| Search for coordinates | – | nominatim.openstreetmap.org, or the service in `FT_GEOCODER_URL` | as above |

The services of OpenStreetMap are run by volunteers. Their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) and
[search usage policy](https://operations.osmfoundation.org/policies/nominatim/) apply to every installation. Normal use within a family stays
far below their limits. If you expect more, or if the services ask you to stop, set `FT_TILE_URL`, `FT_TILE_ATTRIBUTION` and `FT_GEOCODER_URL` to
other services, or to `0` to switch them off (see the settings in the [README](README.md#settings)). That needs a restart, but no new version.

## In the Docker image

The image is based on [`node:24-alpine`](https://hub.docker.com/_/node): Node.js (MIT licence, with SQLite in the public domain and other
bundled components) and Alpine Linux with its packages. Their licences are in the image and with the respective projects.

## For the tests only

Playwright (Apache-2.0) with Chromium, if you install it yourself.

## Made for this project

The logo and the portraits of the demo are drawn for Nardane and are under the same licence as the code. The people in the demo and in the tests
are invented; any resemblance to real people is a coincidence.
