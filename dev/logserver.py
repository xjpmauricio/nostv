"""Recebe o registo da app na TV (só para desenvolvimento).
A app (versão instalada pelo Instalar.ps1) envia linhas para http://<este PC>:8793/log
e este servidor junta-as em nosapp/.sessao/tv.log (fora do git).
Uso: python nosapp/dev/logserver.py"""
import datetime
import http.server
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG = os.path.join(ROOT, ".sessao", "tv.log")


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")

    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n).decode("utf-8", "replace")
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a", encoding="utf-8") as f:
            stamp = datetime.datetime.now().strftime("%H:%M:%S")
            for line in body.splitlines():
                f.write(stamp + " " + line + "\n")
        self.send_response(204); self._cors(); self.end_headers()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(("0.0.0.0", 8793), Handler).serve_forever()
