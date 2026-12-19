"""Loopback preview of the demo. Does not serve project files or directory listings."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

page = Path(__file__).resolve().parents[1] / "南开闪送.html"

class Demo(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] not in ["/", "/index.html"]:
            self.send_error(404)
            return
        body = page.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 8619), Demo)
    print("http://127.0.0.1:8619/", flush=True)
    server.serve_forever()
