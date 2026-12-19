MapLibre GL JS worker, version 6.18.0

Source: https://unpkg.com/maplibre-gl@6.18.0/dist/maplibre-gl-worker.mjs
License: 3-Clause BSD; see MapLibre-LICENSE.txt.

The published self-contained module worker is included without code changes.
Its file extension is .js to support static hosts and the local server's
JavaScript MIME mapping. It is still launched as a module worker by MapLibre.

The application calls setWorkerUrl() with this same-origin asset before
creating the vector map. No tiles are bundled or prefetched; map requests
continue to use the browser cache and the OpenStreetMap vector tile service.
