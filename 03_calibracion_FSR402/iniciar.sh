#!/usr/bin/env sh
# FSR402 - Inicia la aplicación local en http://localhost:8402 (Linux / macOS)
cd "$(dirname "$0")" || exit 1
exec python3 tools/server.py "$@"
