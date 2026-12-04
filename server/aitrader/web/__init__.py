"""HTML pages: the results dashboard and the live board share base.css + charts.js."""
from pathlib import Path

HERE = Path(__file__).parent


def render(page: str) -> str:
    html = (HERE / page).read_text()
    return (html.replace("/*__BASE_CSS__*/", (HERE / "base.css").read_text())
                .replace("/*__CHARTS_JS__*/", (HERE / "charts.js").read_text()))
