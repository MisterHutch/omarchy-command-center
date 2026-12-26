#!/usr/bin/env bash
# Opens the page once this plugin's own server answers on the port.
set -euo pipefail

port=8765
for ((attempt = 0; attempt < 20; attempt++)); do
  if curl --silent --head --request GET --max-time 1 "http://127.0.0.1:$port/" 2>/dev/null | grep -qi '^server: CommandCenter'; then
    exec omarchy-launch-webapp "http://command.localhost:$port"
  fi
  sleep 0.25
done

notify-send 'Omarchy Command Center' "The local server is not answering. Check that nothing else uses port $port, then disable and re-enable the plugin."
exit 1
