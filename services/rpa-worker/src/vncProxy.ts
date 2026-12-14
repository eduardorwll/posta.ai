import {
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { connect as netConnect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import type { EphemeralSessionStore } from './sessionTokens.ts';

export const VNC_COOKIE_NAME = 'posta_vnc_grant';

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawValue);
    } catch {
      out[key] = rawValue;
    }
  }
  return out;
}

export function proxyVncHttp(
  req: IncomingMessage,
  res: ServerResponse,
  pathnameAndQuery: string,
  novncPort: number,
  onUnavailable: () => void
): void {
  const targetPath = pathnameAndQuery.replace(/^\/vnc/, '') || '/';
  const upstreamReq = httpRequest(
    {
      hostname: '127.0.0.1',
      port: novncPort,
      path: targetPath,
      method: req.method,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${novncPort}`,
      },
      timeout: 30_000,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('error', () => {
    onUnavailable();
  });

  req.pipe(upstreamReq);
}

export function createVncUpgradeHandler(
  sessionStore: Pick<EphemeralSessionStore, 'validateVncGrant'>,
  novncPort: number
) {
  return (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (!url.pathname.startsWith('/vnc')) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const grant = sessionStore.validateVncGrant(cookies[VNC_COOKIE_NAME] ?? '');
      if (!grant) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      const upstreamSocket: Socket = netConnect(novncPort, '127.0.0.1', () => {
        const upstreamPath = (url.pathname.replace(/^\/vnc/, '') || '/websockify') + url.search;
        const headerLines = [`GET ${upstreamPath} HTTP/1.1`];
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          if (key.toLowerCase() === 'host') {
            headerLines.push(`host: 127.0.0.1:${novncPort}`);
          } else if (Array.isArray(value)) {
            for (const v of value) headerLines.push(`${key}: ${v}`);
          } else {
            headerLines.push(`${key}: ${value}`);
          }
        }
        upstreamSocket.write(`${headerLines.join('\r\n')}\r\n\r\n`);
        if (head.length > 0) {
          upstreamSocket.write(head);
        }
        upstreamSocket.pipe(socket);
        socket.pipe(upstreamSocket);
      });

      upstreamSocket.on('error', () => {
        socket.destroy();
      });
      socket.on('error', () => {
        upstreamSocket.destroy();
      });
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
    }
  };
}
