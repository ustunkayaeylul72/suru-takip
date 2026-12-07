"""GitHub Pages için statik PWA paketini (dist/) oluşturan derleme betiği."""

from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"


def build() -> None:
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True, exist_ok=True)

    # Statik varlıkları kopyala (uploads hariç)
    static_dst = DIST / "static"
    shutil.copytree(
        ROOT / "static",
        static_dst,
        ignore=shutil.ignore_patterns("uploads"),
    )

    # index.html'i göreceli yollar ve static-mode meta etiketiyle üret
    html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")
    html = html.replace(
        '<meta name="theme-color" content="#0f766e" />',
        '<meta name="theme-color" content="#0f766e" />\n  <meta name="app-mode" content="static" />',
    )
    html = html.replace('href="/manifest.json"', 'href="./manifest.json"')
    html = html.replace('href="/static/', 'href="./static/')
    html = html.replace('src="/static/', 'src="./static/')
    (DIST / "index.html").write_text(html, encoding="utf-8")

    # manifest.json & sw.js dosyalarını kök dizine göreceli yollarla kopyala
    manifest = (ROOT / "static" / "manifest.json").read_text(encoding="utf-8")
    manifest = manifest.replace('"start_url": "/"', '"start_url": "./"')
    manifest = manifest.replace('"/static/', '"./static/')
    (DIST / "manifest.json").write_text(manifest, encoding="utf-8")

    sw = (ROOT / "static" / "sw.js").read_text(encoding="utf-8")
    sw = sw.replace('"/static/', '"./static/').replace('"/"', '"./"')
    sw = sw.replace('"/api/', '"./api/')
    (DIST / "sw.js").write_text(sw, encoding="utf-8")

    # Jekyll işlemini devre dışı bırak
    (DIST / ".nojekyll").write_text("", encoding="utf-8")
    print(f"GitHub Pages paketi hazir: {DIST}")


if __name__ == "__main__":
    build()
