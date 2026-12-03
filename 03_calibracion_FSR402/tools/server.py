#!/usr/bin/env python3
"""
Servidor local mínimo para la aplicación FSR402 (solo biblioteca estándar).

- Sirve la carpeta app/ en http://localhost:8402 (solo interfaz de bucle local).
- Web Serial exige un contexto seguro: http://localhost lo es; file:// no.
- Fuerza los tipos MIME correctos (.js como text/javascript): en algunos
  Windows el registro asocia .js a text/plain y los módulos ES no cargan.

Uso:  python tools/server.py [--port 8402] [--no-browser]
"""
import argparse
import functools
import http.server
import os
import socketserver
import sys
import threading
import webbrowser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
        "": "application/octet-stream",
    }

    def end_headers(self):
        # Sin caché: tras editar el código basta con recargar la página.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # silencioso


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8402)
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()

    handler = functools.partial(Handler, directory=os.path.normpath(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    try:
        httpd = socketserver.ThreadingTCPServer(("127.0.0.1", a.port), handler)
    except OSError:
        print(f"[!] El puerto {a.port} está ocupado. ¿La aplicación ya está abierta?")
        print(f"    Abra http://localhost:{a.port} o use --port <otro>.")
        sys.exit(1)

    url = f"http://localhost:{a.port}/"
    print("=" * 60)
    print(" FSR402 · Banco de caracterización")
    print(f" Aplicación disponible en: {url}")
    print(" Abra esa dirección en Google Chrome o Microsoft Edge.")
    print(" Cierre esta ventana (o Ctrl+C) para detener el servidor.")
    print("=" * 60)
    if not a.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
