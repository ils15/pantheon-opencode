"""Gate: every shipped ``src/mcp/*.py`` module must have a real consumer.

Issue #162 — ``src/mcp/toon_codec.py`` was published by the ``src/mcp/*.py``
glob in ``package.json`` ``files`` (and therefore landed in the npm tarball)
while nothing in the package ever imported it: no static import, no
``importlib`` string, no installer registration, and no reference in
``pyproject.toml`` or ``CHANGELOG.md``. 489 lines of dead code shipped to every
consumer.

This gate prevents the class of regression: a module added under ``src/mcp/``
may only ship when it is reachable from the runtime — either imported by
another shipped ``src/mcp/`` module, or registered as a runnable MCP server by
the shipped wiring. Anything else must be added to ``ALLOWED_UNREFERENCED``
below with a comment explaining why it ships.

Reachability is decided from the actual wiring, not from filenames:

* The five Python FastMCP servers are now the opt-in legacy path; the default
  runtime is the native ``src/mcp/pantheon-mcp-server.mjs``. The shipped
  authority for the Python entrypoints is therefore the installer's
  server → entrypoint identity map — ``PANTHEON_MCP_ENTRYPOINTS`` in
  ``scripts/install/config-migration.mjs`` — which heals user configs that
  still point at these files, and whose keys are exactly the ``--server``
  names the native bridge accepts.
* Server entrypoints import their collaborators (e.g. ``mcp_resources``
  imports ``eval_store``, ``memory_mcp`` imports ``mcp_codemap_module``), which
  transitively covers library modules. ``_pantheon_paths`` is imported by
  every server too.

This gate FAILS CLOSED. The previous version read
``scripts/install/opencode.mjs``, a file deleted in the native-plugin
migration, and its ``_installed_servers`` helper degraded to "every shipped
module is reachable" when the file was missing — so the gate silently passed
everything and could not catch the regression it exists for. A missing or
unparseable wired source now raises; it must never be read as "all reachable".
"""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
MCP_DIR = REPO_ROOT / "src" / "mcp"
PACKAGE_JSON = REPO_ROOT / "package.json"

# The shipped file that names the Python MCP entrypoints (see module docstring).
WIRED_SOURCE = REPO_ROOT / "scripts" / "install" / "config-migration.mjs"

_ENTRYPOINT_BLOCK = re.compile(
    r"export\s+const\s+PANTHEON_MCP_ENTRYPOINTS\s*=\s*Object\.freeze\(\s*"
    r"\{(?P<body>[^}]*)\}",
    re.DOTALL,
)
_ENTRYPOINT_PAIR = re.compile(
    r"['\"](?P<server>[a-z0-9-]+)['\"]\s*:\s*['\"](?P<script>[a-z0-9_]+\.py)['\"]"
)

# Server identities the wiring must keep declaring. If the map is renamed or
# split, update this gate deliberately; a silent shrink would weaken the seed.
KNOWN_ENTRYPOINTS: dict[str, str] = {
    "pantheon-code-mode": "code_mode.py",
    "pantheon-memory": "memory_mcp.py",
    "pantheon-persistence": "mcp_persistence.py",
    "pantheon-resources": "mcp_resources.py",
    "pantheon-vision": "pantheon_vision.py",
}

# Modules that ship despite not being reachable from the runtime graph.
# Each entry must explain why the module is published.
ALLOWED_UNREFERENCED: dict[str, str] = {
    # "some_module.py": "why it ships despite no runtime consumer",
}


def _shipped_mcp_modules() -> set[str]:
    """Resolve the ``src/mcp/*.py`` files the npm tarball actually ships.

    The ``files`` allow-list is evaluated with glob expansion and honouring
    ``!`` negations, mirroring how npm selects what goes into the tarball.
    """
    assert PACKAGE_JSON.is_file(), "package.json missing — cannot resolve files"
    globs: list[str] = json.loads(PACKAGE_JSON.read_text())["files"]

    shipped: set[str] = set()
    for pattern in globs:
        if not (pattern.startswith("src/mcp/") and pattern.endswith(".py")):
            continue
        name = pattern.rsplit("/", 1)[-1]
        if pattern.startswith("!"):
            # A negation removes a previously matched file.
            shipped.discard(name)
        elif "*" in name:
            shipped.update(p.name for p in MCP_DIR.glob(name))
        else:
            shipped.add(name)
    return shipped


def _wired_entrypoints() -> dict[str, str]:
    """Parse the shipped server → entrypoint map.

    Fails closed: a missing file, a missing declaration or an empty parse all
    raise. Returning ``{}`` here would make ``_installed_servers`` seed nothing
    and report every shipped module as dead; returning ``shipped`` (the old
    behaviour) is worse — it reports every shipped module as reachable.
    """
    if not WIRED_SOURCE.is_file():
        raise AssertionError(
            "wired MCP source missing: "
            f"{WIRED_SOURCE.relative_to(REPO_ROOT)} — the dead-code gate cannot "
            "decide reachability without it. Point WIRED_SOURCE at the shipped "
            "file that names the Python MCP entrypoints."
        )
    text = WIRED_SOURCE.read_text()
    block = _ENTRYPOINT_BLOCK.search(text)
    if block is None:
        raise AssertionError(
            f"{WIRED_SOURCE.relative_to(REPO_ROOT)} no longer declares "
            "PANTHEON_MCP_ENTRYPOINTS. The gate is fail-closed on purpose: "
            "update WIRED_SOURCE / the parser instead of letting every shipped "
            "module count as reachable."
        )
    pairs = {
        match.group("server"): match.group("script")
        for match in _ENTRYPOINT_PAIR.finditer(block.group("body"))
    }
    if not pairs:
        raise AssertionError(
            "PANTHEON_MCP_ENTRYPOINTS parsed empty — the wiring block exists but "
            "no server/entrypoint pair could be read. Fix the parser."
        )
    return pairs


def _installed_servers(shipped: set[str]) -> set[str]:
    """Explicit shipped MCP servers the wiring declares."""
    if not shipped:
        return set()
    return set(_wired_entrypoints().values()) & shipped


def _module_imports(module: Path, shipped: set[str]) -> set[str]:
    """Shipped files a module imports from its own directory (bare imports).

    Imports name the module *stem* (``_pantheon_paths``); the shipped set holds
    *filenames* (``_pantheon_paths.py``). The mapping is explicit so a stem
    comparison can never silently miss every edge again.
    """
    try:
        tree = ast.parse(module.read_text())
    except SyntaxError:
        return set()

    by_stem = {Path(name).stem: name for name in shipped}
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                names.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module and not node.level:
            # MCP servers run with their own directory on sys.path, so a
            # relative-free ``from eval_store import ...`` resolves there.
            # ``from m import *`` (module is None) is not a local import.
            names.add(node.module.split(".")[0])
    return {by_stem[name] for name in names if name in by_stem}


def _reachable_modules() -> set[str]:
    """Transitive closure of wired servers and their imports."""
    shipped = _shipped_mcp_modules()
    imports_by_module = {
        name: _module_imports(MCP_DIR / name, shipped) for name in shipped
    }

    # Seed the graph with the servers the shipped wiring actually names.
    reachable: set[str] = set()
    frontier = _installed_servers(shipped)
    while frontier:
        current = frontier.pop()
        if current in reachable:
            continue
        reachable.add(current)
        frontier |= imports_by_module.get(current, set()) - reachable
    return reachable


_SHIPPED = _shipped_mcp_modules()


def test_wired_source_declares_the_known_entrypoints() -> None:
    """The gate is alive: the wired map parses and keeps the five identities.

    This is the liveness assertion the old gate lacked. Removing a server from
    the wiring (or pointing ``WIRED_SOURCE`` at a deleted file) fails here
    instead of silently widening reachability.
    """
    wired = _wired_entrypoints()
    assert wired == KNOWN_ENTRYPOINTS, (
        "PANTHEON_MCP_ENTRYPOINTS in "
        f"{WIRED_SOURCE.relative_to(REPO_ROOT)} drifted from the gate's contract: "
        f"wired={sorted(wired.items())}, expected={sorted(KNOWN_ENTRYPOINTS.items())}"
    )
    for script in wired.values():
        assert (MCP_DIR / script).is_file(), f"wired entrypoint missing: src/mcp/{script}"
        assert script in _SHIPPED, f"wired entrypoint is not shipped: {script}"


def test_shipped_mcp_modules_are_reachable_from_the_runtime() -> None:
    """Every published ``src/mcp/*.py`` must be imported by or run as live code."""
    reachable = _reachable_modules()
    assert reachable, "reachability seed is empty — the gate would pass vacuously"
    dead = sorted(_SHIPPED - reachable - set(ALLOWED_UNREFERENCED))
    assert not dead, (
        "src/mcp/ modules ship in the npm tarball but nothing in the package "
        "imports or runs them — dead code (issue #162). Either wire them into "
        "the runtime or drop them from the published files. Offenders: "
        f"{dead}. If a module is intentionally shipped unreferenced, add it "
        "to ALLOWED_UNREFERENCED in tests/test_mcp_dead_code.py with a reason."
    )


def test_allowlist_only_covers_modules_that_actually_ship() -> None:
    """Stale allowlist entries would silently re-allow dead code."""
    stale = sorted(set(ALLOWED_UNREFERENCED) - _SHIPPED)
    assert not stale, (
        "ALLOWED_UNREFERENCED references modules that no longer ship: "
        f"{stale} — remove them so the exemption cannot outlive the module."
    )
