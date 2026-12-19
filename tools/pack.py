"""Assemble a single HTML file. No backend, CDN, or build framework at runtime."""
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"

def read(name):
    return (WEB / name).read_text(encoding="utf8")

def base64_asset(name):
    return base64.b64encode((WEB / name).read_bytes()).decode("ascii")

def pack():
    page = read("index.html")
    css = read("style.css").replace("url(heroes.png)", "url(data:image/png;base64," + base64_asset("heroes.png") + ")")
    scripts = "\n".join(read(name + ".js") for name in ("bridge", "icons", "terrain", "map", "app"))
    geo = (ROOT / "data" / "campus.json").read_text(encoding="utf8").replace("<", "\\u003c")
    result = page.replace("/*INLINE_STYLE*/", css).replace("CAMPUS_JSON", geo)
    result = result.replace("ENGINE_BASE64", base64_asset("engine.wasm")).replace("/*INLINE_SCRIPTS*/", scripts)
    target = ROOT / "南开闪送.html"
    target.write_text(result, encoding="utf8", newline="\n")
    print(f"{target.name} ({target.stat().st_size:,} bytes)")

if __name__ == "__main__":
    pack()
