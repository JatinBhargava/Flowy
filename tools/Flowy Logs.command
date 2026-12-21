#!/bin/bash
# Double-click in Finder: the droplet's live logs in your browser (droplet-logs.py next to this file). Close the window to stop.
cd "$(dirname "$0")" && exec python3 droplet-logs.py
