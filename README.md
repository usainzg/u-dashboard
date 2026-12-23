# Run dashboard

An installable web app that reads your own Suunto account and shows, for any run in the last 12 weeks:

- elevation, heart rate and grade-adjusted pace on one profile, with climbs, descents and walked stretches
- a table of each climb and descent
- heart rate at the same pace, compared with similar earlier runs
- how much you walk at each uphill grade
- weekly load, and warnings about faulty data

## How it works

Plain HTML, CSS and JavaScript in `docs/`, with no build step and no server. The browser signs in to
[Suunto's MCP server](https://mcp.suunto.com/mcpguide) with OAuth and PKCE, and calls only its read-only tools.

The sign-in token and loaded runs are kept in the browser, and Disconnect removes them. This repository contains no run data.

## Run it locally

```bash
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Then open http://127.0.0.1:8000.

Independent project, not made or endorsed by Suunto. Grade-adjusted pace uses the Minetti et al. (2002) energy cost model.
