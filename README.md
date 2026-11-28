# Asteroid Alert

Asteroid Alert is a 3D web application that provides real-time information about near-Earth objects (NEOs) such as asteroids and comets. It allows users to track the closest approaches of these objects to Earth, view their trajectories, etc.

## Tech Stack

- Vite+
- React
- Three.js
- NASA API

## NASA API

For laptop development, use a free NASA API key provisioned as `NASA_API_KEY` at `kv/asteroid-alert/dev`. Keep the `system-config` checkout next to this repo and run `npm run dev`. Enter the `laptop-dev` password at the hidden prompt. The launcher passes a short-lived app token over stdin, and the Node server reads the key from the Vault into memory.

Check `/readyz` for Vault readiness. During a temporary outage the server can reuse a validated key for up to 15 minutes, bounded by the app token expiry. The browser uses the seed snapshot if live data is unavailable. Restart the development command to sign in again when the token expires.

On Pi WS the production server signs in to the Vault as the `asteroid-alert-prod` workload, with a client certificate that systemd imports from `/etc/credstore` (System Configuration's `enroll-workload.py`). It reads `NASA_API_KEY` from `kv/asteroid-alert/prod` into memory and refreshes it every minute. During a Vault outage it keeps the last good key for up to 24 hours. A rejected key or a revoked certificate ends that at once. `/readyz` returns 503 until a key is available. There is no `.env.local` in production.

- [NASA NEO Feed API](https://api.nasa.gov/neo/rest/v1/feed/today?detailed=true&api_key=DEMO_KEY)
- [NASA NEO Lookup API](https://api.nasa.gov/neo/rest/v1/neo/3126183?api_key=DEMO_KEY)

### Texture Credits

- Earth textures are from [Solar System Scope](https://www.solarsystemscope.com/textures/), distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
