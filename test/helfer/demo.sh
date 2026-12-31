#!/bin/bash
# Demo-Instanz (frische erfundene Daten) aus DIESEM Arbeitsordner starten: test/helfer/demo.sh [Port] [Datenordner] [keep]
# keep = vorhandene Daten behalten. Beendet vorher nur den Server auf genau diesem Port.
cd "$(dirname "$0")/../.." || exit 1
P=${1:-5195}; D=${2:-.tmp/demo}
pid=$(ss -ltnp "sport = :$P" | grep -oE 'pid=[0-9]+' | cut -d= -f2 | head -1); [ -n "$pid" ] && kill "$pid" && sleep 1
mkdir -p "$(dirname "$D")"
[ "$3" = keep ] || { rm -rf "$D"; node --disable-warning=ExperimentalWarning test/helfer/seed.mjs "$D" 900 || exit 1; }
HOST=127.0.0.1 PORT=$P FT_DATA=$(realpath "$D") FT_BACKUPS=0 FT_DIGEST=0 setsid node --disable-warning=ExperimentalWarning server.mjs > "$D.log" 2>&1 < /dev/null &
sleep 2; tail -1 "$D.log"
