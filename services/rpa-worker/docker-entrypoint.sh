#!/usr/bin/env bash
set -euo pipefail

# Garante permissões seguras para perfis persistentes (suporta binds novos e legados)
mkdir -p /data/profiles /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix

if id -u pwuser >/dev/null 2>&1; then
  chown -R pwuser:pwuser /data/profiles
  chmod 700 /data/profiles
  exec setpriv --reuid=pwuser --regid=pwuser --init-groups -- sh -c \
    'Xvfb :99 -screen 0 430x900x24 -nolisten tcp & sleep 1 && x11vnc -display :99 -localhost -nopw -forever -rfbport 5900 >/dev/null 2>&1 & websockify --web=/usr/share/novnc/ 127.0.0.1:6080 127.0.0.1:5900 >/dev/null 2>&1 & exec node --experimental-strip-types src/worker.ts'
fi

chmod 700 /data/profiles
exec sh -c \
  'Xvfb :99 -screen 0 430x900x24 -nolisten tcp & sleep 1 && x11vnc -display :99 -localhost -nopw -forever -rfbport 5900 >/dev/null 2>&1 & websockify --web=/usr/share/novnc/ 127.0.0.1:6080 127.0.0.1:5900 >/dev/null 2>&1 & exec node --experimental-strip-types src/worker.ts'
