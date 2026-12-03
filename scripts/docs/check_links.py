"""Fail the docs build when an internal link points at a heading that no longer exists.

MkDocs turns `installation.md#recording-from-a-tab` into a plain URL, and nothing checks the
fragment, so renaming a heading leaves a link that silently lands at the top of the page. This
hook runs after the site is written and re-reads the built pages: every relative `href` carrying a
`#fragment` has to reach an `id` on the page it names. Run through `hooks:` in mkdocs.yml, so
`mkdocs build` and `mkdocs gh-deploy` both refuse to finish when a link is stale.
"""

from __future__ import annotations

import posixpath
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from mkdocs.exceptions import PluginError


class _Page(HTMLParser):
    """The `id`s a built page defines and the `href`s it asks for."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: set[str] = set()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            if not value:
                continue
            if name == "id" or (tag == "a" and name == "name"):
                self.ids.add(value)
            elif name == "href":
                self.hrefs.append(value)

    handle_startendtag = handle_starttag


def _read(path: Path) -> _Page:
    page = _Page()
    page.feed(path.read_text(encoding="utf-8", errors="ignore"))
    return page


def on_post_build(config) -> None:  # noqa: ANN001 - MkDocs passes its own config object
    site_dir = Path(config["site_dir"])
    found: dict[Path, _Page | None] = {}

    def page_at(path: Path) -> _Page | None:
        if path not in found:
            found[path] = _read(path) if path.is_file() else None
        return found[path]

    problems: list[str] = []
    for html in sorted(site_dir.rglob("*.html")):
        source = html.relative_to(site_dir).as_posix()
        current = page_at(html)
        if current is None:
            continue
        for href in current.hrefs:
            href = href.strip()
            if not href or href.startswith(("http://", "https://", "//", "mailto:", "javascript:", "data:", "/")):
                continue
            url = urlsplit(href)
            if not url.fragment:
                continue
            fragment = unquote(url.fragment)
            target = html
            if url.path:
                path = posixpath.normpath(posixpath.join(posixpath.dirname(source), unquote(url.path)))
                target = site_dir / path
                if path.endswith("/") or target.is_dir():
                    target = target / "index.html"
            target_page = page_at(target)
            where = target.relative_to(site_dir).as_posix()
            if target_page is None:
                problems.append(f"{source}: {href} -> {where} does not exist")
            elif fragment not in target_page.ids:
                problems.append(f"{source}: {href} -> no id {fragment!r} on {where}")

    if problems:
        raise PluginError(
            f"{len(problems)} internal link(s) point at a heading that is not there:\n  "
            + "\n  ".join(problems)
        )
