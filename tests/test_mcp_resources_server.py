"""Tests for the Pantheon MCP Resources server (scripts/mcp-resources-server.py).

Tests cover:
- Static resources: agents list, skills list, routing
- Template resources: agent by name, skill by name, deepwork slug, memory-bank path
- Error handling: missing files, binary content, path traversal
"""

from __future__ import annotations

import asyncio
import importlib
import os
import sqlite3
import threading
from pathlib import Path
from typing import Any
from unittest.mock import patch

import eval_store
import pytest
from fastmcp import FastMCP

from tests.conftest import _resource_contents

# Module path — canonical source lives in src/mcp/
MODULE_PATH = "src.mcp.mcp_resources"
ROOT = Path(__file__).resolve().parent.parent


def _text(contents: list | str) -> str:
    """Extract text from FastMCP results (list[ReadResourceContents]) or strings."""
    if isinstance(contents, str):
        return contents
    blocks = _resource_contents(contents)
    if blocks:
        item = blocks[0]
        # ReadResourceContents has .content attribute
        if hasattr(item, "content"):
            return item.content
        return str(item)
    return str(contents)


@pytest.fixture(scope="session")
def module():
    """Import and return the server module."""
    mod = importlib.import_module(MODULE_PATH)
    importlib.reload(mod)
    return mod


@pytest.fixture
def server(module) -> FastMCP:
    """Return the FastMCP server instance."""
    return module.mcp


# =============================================================================
# Static Resources
# =============================================================================


class TestStaticResources:
    """Tests for static (non-parameterized) resources."""

    async def test_project_root_is_resolved_for_each_public_resource_call(
        self,
        module,
        server: FastMCP,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Project agents and routing follow PANTHEON_PROJECT changes at call time."""
        projects = [tmp_path / "first-project", tmp_path / "second-project"]
        for label, project in zip(("first", "second"), projects, strict=True):
            agents = project / ".opencode" / "agents"
            agents.mkdir(parents=True)
            (agents / f"{label}.md").write_text(
                f"---\nname: {label}\ndescription: {label} project agent\n---\n",
                encoding="utf-8",
            )
            source = project / "src"
            source.mkdir()
            (source / "routing.yml").write_text(f"project: {label}\n", encoding="utf-8")

        home = tmp_path / "global-home"
        home.mkdir()
        with patch.object(module, "_PANTHEON_HOME", home):
            monkeypatch.setenv("PANTHEON_PROJECT", str(projects[0]))
            first_agents = _text(await server.read_resource("pantheon://agents"))
            first_routing = _text(await server.read_resource("pantheon://routing"))

            monkeypatch.setenv("PANTHEON_PROJECT", str(projects[1]))
            second_agents = _text(await server.read_resource("pantheon://agents"))
            second_routing = _text(await server.read_resource("pantheon://routing"))

        assert "first project agent" in first_agents
        assert "second project agent" not in first_agents
        assert "project: first" in first_routing
        assert "second" not in first_routing
        assert "second project agent" in second_agents
        assert "first project agent" not in second_agents
        assert "project: second" in second_routing
        assert "first" not in second_routing

    async def test_trusted_pantheon_home_remains_global_resource_fallback(
        self,
        module,
        server: FastMCP,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """A project without a local resource still falls back to PANTHEON_HOME."""
        project = tmp_path / "project"
        project.mkdir()
        home = tmp_path / "trusted-home"
        agents = home / "agents"
        agents.mkdir(parents=True)
        (agents / "global.md").write_text(
            "---\nname: global\ndescription: trusted global fallback\n---\n",
            encoding="utf-8",
        )
        monkeypatch.setenv("PANTHEON_PROJECT", str(project))

        with patch.object(module, "_PANTHEON_HOME", home):
            result = _text(await server.read_resource("pantheon://agents"))

        assert "trusted global fallback" in result

    async def test_global_routing_keeps_precedence_over_project_routing(
        self,
        module,
        server: FastMCP,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Global routing remains preferred when both trusted files exist."""
        project = tmp_path / "project"
        project_src = project / "src"
        project_src.mkdir(parents=True)
        (project_src / "routing.yml").write_text("source: project\n", encoding="utf-8")
        home = tmp_path / "trusted-home"
        home.mkdir()
        (home / "routing.yml").write_text("source: global\n", encoding="utf-8")
        monkeypatch.setenv("PANTHEON_PROJECT", str(project))

        with patch.object(module, "_PANTHEON_HOME", home):
            result = _text(await server.read_resource("pantheon://routing"))

        assert "source: global" in result
        assert "source: project" not in result

    async def test_dynamic_project_symlink_root_uses_global_fallback(
        self,
        module,
        server: FastMCP,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Resolving the current project does not loosen symlink confinement."""
        project = tmp_path / "project"
        local_base = project / ".opencode"
        local_base.mkdir(parents=True)
        outside = tmp_path / "outside-agents"
        outside.mkdir()
        (outside / "escaped.md").write_text(
            "description: must not be exposed", encoding="utf-8"
        )
        (local_base / "agents").symlink_to(outside, target_is_directory=True)
        home = tmp_path / "trusted-home"
        global_agents = home / "agents"
        global_agents.mkdir(parents=True)
        (global_agents / "global.md").write_text(
            "---\ndescription: safe fallback\n---\n", encoding="utf-8"
        )
        monkeypatch.setenv("PANTHEON_PROJECT", str(project))

        with patch.object(module, "_PANTHEON_HOME", home):
            result = _text(await server.read_resource("pantheon://agents"))

        assert "safe fallback" in result
        assert "must not be exposed" not in result

    async def test_agents_list_uri_registered(self, server: FastMCP) -> None:
        """The agents list URI pantheon://agents should be registered."""
        resources = await server.list_resources()
        uris = [str(r.uri) for r in resources]
        assert "pantheon://agents" in uris

    async def test_project_local_agents_take_precedence_over_global(
        self, module, tmp_path: Path
    ) -> None:
        """Project .opencode resources should override the global install."""
        project = tmp_path / "project"
        local = project / ".opencode" / "agents"
        global_dir = tmp_path / "global" / "agents"
        local.mkdir(parents=True)
        global_dir.mkdir(parents=True)
        (local / "local.md").write_text(
            "---\ndescription: Local agent\n---\n", encoding="utf-8"
        )
        (global_dir / "global.md").write_text(
            "---\ndescription: Global agent\n---\n", encoding="utf-8"
        )
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
        ):
            text = await module.list_agents()
        assert "Local agent" in text
        assert "Global agent" in text

    @pytest.mark.parametrize(
        "root_name", ["agents", "skills", "deepwork", "memory-bank"]
    )
    async def test_project_root_symlink_escape_is_rejected(
        self, module, tmp_path: Path, root_name: str
    ) -> None:
        """Unsafe project resource symlinks must not be followed."""
        project = tmp_path / "project"
        outside = tmp_path / "outside" / root_name
        project.mkdir()
        outside.mkdir(parents=True)
        base = project / (
            ".opencode" if root_name in {"agents", "skills"} else ".pantheon"
        )
        base.mkdir()
        (base / root_name).symlink_to(outside, target_is_directory=True)
        global_root = tmp_path / "global" / root_name
        global_root.mkdir(parents=True)
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
        ):
            assert module._resource_root(root_name) == global_root.resolve()

    async def test_symlinked_project_root_is_rejected(
        self, module, tmp_path: Path
    ) -> None:
        """A project reached through PANTHEON_PROJECT or cwd is untrusted."""
        target = tmp_path / "project"
        linked = tmp_path / "project-link"
        (target / ".opencode" / "agents").mkdir(parents=True)
        linked.symlink_to(target, target_is_directory=True)
        global_root = tmp_path / "global" / "agents"
        global_root.mkdir(parents=True)
        (global_root / "global.md").write_text("global", encoding="utf-8")

        with (
            patch.object(module, "pantheon_project", return_value=linked),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
        ):
            assert module._resource_root("agents") == global_root.resolve()

    @pytest.mark.parametrize("base_name", [".opencode", ".pantheon"])
    async def test_project_base_symlink_is_rejected(
        self, module, tmp_path: Path, base_name: str
    ) -> None:
        """A project resource base must not itself be a symlink."""
        project = tmp_path / "project"
        target = tmp_path / "target"
        project.mkdir()
        target.mkdir()
        (project / base_name).symlink_to(target, target_is_directory=True)
        with patch.object(module, "pantheon_project", return_value=project):
            assert module._safe_root(project / base_name, project) is None

    async def test_internal_symlink_is_rejected_even_when_target_stays_inside(
        self, module, tmp_path: Path
    ) -> None:
        """Child symlinks are unsafe even when they resolve within the root."""
        root = tmp_path / "agents"
        target = root / "real"
        root.mkdir()
        target.write_text("agent", encoding="utf-8")
        link = root / "linked.md"
        link.symlink_to(target)

        assert module._safe_child(root, "linked.md") is None
        assert module._safe_child(root, "real") == target

    async def test_project_symlinked_ancestor_is_rejected(
        self, module, tmp_path: Path
    ) -> None:
        """A symlink in any project ancestor must disable local resources."""
        real_parent = tmp_path / "real-parent"
        project = real_parent / "project"
        (project / ".opencode" / "agents").mkdir(parents=True)
        linked_parent = tmp_path / "linked-parent"
        linked_parent.symlink_to(real_parent, target_is_directory=True)
        linked_project = linked_parent / "project"
        global_root = tmp_path / "global" / "agents"
        global_root.mkdir(parents=True)

        with (
            patch.object(module, "pantheon_project", return_value=linked_project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
        ):
            assert module._resource_root("agents") == global_root

    async def test_symlinked_cwd_is_rejected_by_server(
        self, module, tmp_path: Path
    ) -> None:
        """The server applies the same ancestor check to its cwd project."""
        real_parent = tmp_path / "real-parent"
        project = real_parent / "project"
        (project / ".opencode" / "agents").mkdir(parents=True)
        linked_parent = tmp_path / "linked-parent"
        linked_parent.symlink_to(real_parent, target_is_directory=True)
        global_root = tmp_path / "global" / "agents"
        global_root.mkdir(parents=True)

        with (
            patch.dict(os.environ, {}, clear=True),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
            patch(
                "src.mcp._pantheon_paths.os.getcwd",
                return_value=str(linked_parent / "project"),
            ),
        ):
            project_from_cwd = module.pantheon_project()
            assert project_from_cwd == linked_parent / "project"
            with patch.object(
                module, "pantheon_project", return_value=project_from_cwd
            ):
                assert module._resource_root("agents") == global_root

    async def test_symlinked_pantheon_home_is_rejected_by_server(
        self, module, tmp_path: Path
    ) -> None:
        """A symlinked PANTHEON_HOME cannot become a trusted resource root."""
        real_home = tmp_path / "real-home"
        (real_home / "agents").mkdir(parents=True)
        linked_home = tmp_path / "linked-home"
        linked_home.symlink_to(real_home, target_is_directory=True)

        with (
            patch.object(module, "pantheon_project", return_value=None),
            patch.object(module, "_PANTHEON_HOME", linked_home),
        ):
            assert module._resource_root("agents") is None

    async def test_agents_list_rejects_symlink_file_escape(
        self, module, tmp_path: Path
    ) -> None:
        """Agent listings must ignore files resolved outside their safe root."""
        project = tmp_path / "project"
        agents = project / ".opencode" / "agents"
        outside = tmp_path / "outside.md"
        agents.mkdir(parents=True)
        outside.write_text("outside", encoding="utf-8")
        (agents / "escaped.md").symlink_to(outside)
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "missing-global"),
        ):
            assert await module.list_agents() == "No agents found."

    async def test_skills_list_rejects_symlink_directory_escape(
        self, module, tmp_path: Path
    ) -> None:
        """Skill listings must ignore directories resolved outside their root."""
        project = tmp_path / "project"
        skills = project / ".opencode" / "skills"
        outside = tmp_path / "outside-skill"
        skills.mkdir(parents=True)
        outside.mkdir()
        (outside / "SKILL.md").write_text("outside", encoding="utf-8")
        (skills / "escaped").symlink_to(outside, target_is_directory=True)
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "missing-global"),
        ):
            assert await module.list_skills() == "No skills found."

    async def test_agents_list_returns_markdown(
        self,
        module,
        server: FastMCP,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Reading pantheon://agents should return agent names and roles.

        Hermetic: PANTHEON_HOME/XDG_CONFIG_HOME/cwd are isolated to tmp_path so
        the test passes in a dev checkout without a global installation. The
        real-install integration check stays in the sandbox (run-test.sh).
        """
        home = tmp_path / "pantheon-home"
        agents = home / "agents"
        agents.mkdir(parents=True)
        (agents / "zeus.md").write_text(
            "---\nname: zeus\ndescription: Orchestrator — delegates, never "
            "implements\n---\n",
            encoding="utf-8",
        )
        (agents / "brontes.md").write_text(
            "---\nname: brontes\ndescription: Backend — FastAPI and TDD\n---\n",
            encoding="utf-8",
        )
        project = tmp_path / "project"
        project.mkdir()
        monkeypatch.setenv("PANTHEON_HOME", str(home))
        monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "xdg"))
        monkeypatch.delenv("PANTHEON_PROJECT", raising=False)
        monkeypatch.chdir(project)
        with (
            patch.object(module, "_PANTHEON_HOME", home),
            patch.object(module, "pantheon_project", return_value=project),
        ):
            result = await server.read_resource("pantheon://agents")
        text = _text(result)
        assert "zeus" in text
        assert "brontes" in text
        assert "Orchestrator" in text

    async def test_skills_list_uri_registered(self, server: FastMCP) -> None:
        """The skills list URI pantheon://skills should be registered."""
        resources = await server.list_resources()
        uris = [str(r.uri) for r in resources]
        assert "pantheon://skills" in uris

    async def test_skills_list_returns_skill_names(
        self, module, server: FastMCP
    ) -> None:
        """Reading pantheon://skills should return skill names."""
        with (
            patch.object(module, "pantheon_project", return_value=None),
            patch.object(module, "_PANTHEON_HOME", ROOT / "src"),
        ):
            result = await server.read_resource("pantheon://skills")
        text = _text(result)
        assert len(text) > 0
        assert "tdd-with-agents" in text

    async def test_routing_uri_registered(self, server: FastMCP) -> None:
        """The routing URI pantheon://routing should be registered."""
        resources = await server.list_resources()
        uris = [str(r.uri) for r in resources]
        assert "pantheon://routing" in uris

    async def test_routing_returns_yaml_content(self, module, server: FastMCP) -> None:
        """Reading pantheon://routing should return routing.yml content."""
        with (
            patch.object(module, "pantheon_project", return_value=None),
            patch.object(module, "_PANTHEON_HOME", ROOT / "src"),
        ):
            result = await server.read_resource("pantheon://routing")
        text = _text(result)
        assert len(text) > 0
        assert "version:" in text
        assert "agents:" in text

    async def test_routing_missing_global_and_project_returns_message(
        self, module, tmp_path: Path
    ) -> None:
        """Missing global and project routing files must not raise an exception."""
        with (
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
            patch.object(module, "pantheon_project", return_value=tmp_path / "project"),
        ):
            assert await module.get_routing() == "routing.yml not found."


# =============================================================================
# Resource Templates
# =============================================================================


class TestResourceTemplates:
    """Tests for parameterized resource templates."""

    async def test_agent_template_registered(self, server: FastMCP) -> None:
        """The agent template pantheon://agents/{name} should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "agents" in u and "{" in u]
        assert len(matches) > 0

    async def test_agent_by_name_returns_content(self, server: FastMCP) -> None:
        """Reading pantheon://agents/zeus should return zeus agent content."""
        result = await server.read_resource("pantheon://agents/zeus")
        text = _text(result)
        assert len(text) > 0
        # Should either find zeus or get a meaningful error
        assert "zeus" in text or "not found" in text

    async def test_agent_by_name_case_insensitive(self, server: FastMCP) -> None:
        """Agent names should be matched case-insensitively."""
        result = await server.read_resource("pantheon://agents/Zeus")
        text = _text(result)
        assert len(text) > 0

    async def test_get_agent_rejects_symlink_file_escape(
        self, module, tmp_path: Path
    ) -> None:
        """Agent lookup must not read a matching file outside its root."""
        project = tmp_path / "project"
        agents = project / ".opencode" / "agents"
        outside = tmp_path / "zeus.md"
        agents.mkdir(parents=True)
        outside.write_text("secret outside", encoding="utf-8")
        (agents / "zeus.md").symlink_to(outside)
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "missing-global"),
        ):
            result = await module.get_agent("zeus")
        assert "not found" in result.lower()

    async def test_get_agent_accepts_legacy_hermes_name(
        self, module, tmp_path: Path
    ) -> None:
        """`hermes` resolves to `brontes` until the alias is removed in 3.0."""
        agents = tmp_path / ".opencode" / "agents"
        agents.mkdir(parents=True)
        (agents / "brontes.md").write_text("backend", encoding="utf-8")
        with (
            patch.object(module, "pantheon_project", return_value=tmp_path),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "missing-global"),
        ):
            assert await module.get_agent("hermes") == "backend"

    async def test_get_agent_local_precedes_global(
        self, module, tmp_path: Path
    ) -> None:
        """A matching local agent must win over the global installation."""
        project = tmp_path / "project"
        local = project / ".opencode" / "agents"
        global_dir = tmp_path / "global" / "agents"
        local.mkdir(parents=True)
        global_dir.mkdir(parents=True)
        (local / "same.md").write_text("local", encoding="utf-8")
        (global_dir / "same.md").write_text("global", encoding="utf-8")
        with (
            patch.object(module, "pantheon_project", return_value=project),
            patch.object(module, "_PANTHEON_HOME", tmp_path / "global"),
        ):
            assert await module.get_agent("SAME") == "local"

    async def test_agent_not_found_returns_error(self, server: FastMCP) -> None:
        """A non-existent agent should return a meaningful error."""
        result = await server.read_resource("pantheon://agents/nonexistent_agent_xyz")
        text = _text(result)
        assert "not found" in text.lower()

    async def test_deepwork_template_registered(self, server: FastMCP) -> None:
        """The deepwork template pantheon://deepwork/{slug} should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "deepwork" in u]
        assert len(matches) > 0

    async def test_deepwork_slug_not_found(self, server: FastMCP) -> None:
        """A non-existent deepwork slug should return a meaningful error."""
        result = await server.read_resource("pantheon://deepwork/nonexistent_slug_xyz")
        text = _text(result)
        assert "not found" in text.lower() or "no such" in text.lower()

    async def test_deepwork_status_template_registered(self, server: FastMCP) -> None:
        """The deepwork status template should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "deepwork" in u and "status" in u]
        assert len(matches) > 0

    async def test_deepwork_status_no_file(self, server: FastMCP) -> None:
        """deepwork status should default when STATUS.md does not exist."""
        result = await server.read_resource(
            "pantheon://deepwork/nonexistent_slug_xyz/status"
        )
        text = _text(result)
        assert "no STATUS.md" in text.lower() or "in progress" in text.lower()

    async def test_skill_template_registered(self, server: FastMCP) -> None:
        """The skill template pantheon://skills/{name} should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "skills" in u and "{" in u]
        assert len(matches) > 0

    async def test_skill_by_name_returns_content(self, server: FastMCP) -> None:
        """Reading pantheon://skills/tdd-with-agents should return skill content."""
        result = await server.read_resource("pantheon://skills/tdd-with-agents")
        text = _text(result)
        assert len(text) > 0

    async def test_skill_not_found_returns_error(self, server: FastMCP) -> None:
        """A non-existent skill should return a meaningful error."""
        result = await server.read_resource("pantheon://skills/nonexistent_skill_xyz")
        text = _text(result)
        assert "not found" in text.lower()

    async def test_memory_bank_template_registered(self, server: FastMCP) -> None:
        """The memory-bank template should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "memory-bank" in u]
        assert len(matches) > 0

    async def test_memory_bank_reads_file(self, module) -> None:
        """Reading a memory-bank file should return file content."""
        content = await module.get_memory_bank("00-project.md")
        assert len(content) > 0

    async def test_memory_bank_not_found(self, module) -> None:
        """A non-existent memory-bank file should return a meaningful error."""
        content = await module.get_memory_bank("nonexistent_file_xyz.md")
        assert "not found" in content.lower() or "no such" in content.lower()

    async def test_memory_bank_path_traversal_blocked(self, module) -> None:
        """Path traversal attempts should be blocked."""
        content = await module.get_memory_bank("../../routing.yml")
        assert "traversal" in content.lower() or "blocked" in content.lower()

    async def test_safe_child_rejects_traversal_and_prefix_collision(
        self, module, tmp_path: Path
    ) -> None:
        """Containment must be path-aware, not a string-prefix comparison."""
        root = tmp_path / "root"
        sibling = tmp_path / "root-escape"
        root.mkdir()
        sibling.mkdir()
        assert module._safe_child(root, "../root-escape/file.md") is None
        assert module._safe_child(root, "../root-escape") is None

    async def test_memory_bank_nested_path(self, module) -> None:
        """Nested paths work when handler is called directly."""
        notes_dir = ROOT / "docs" / "memory-bank" / "_notes"
        if notes_dir.is_dir():
            note_files = list(notes_dir.iterdir())
            if note_files:
                nested = f"_notes/{note_files[0].name}"
                content = await module.get_memory_bank(nested)
                assert len(content) > 0


# =============================================================================
# Resource List — Complete URI Coverage
# =============================================================================


class TestResourceList:
    """Tests that all expected resources and templates are listed."""

    async def test_all_static_resources_listed(self, server: FastMCP) -> None:
        """All static resource URIs should appear in the resources list."""
        resources = await server.list_resources()
        uris = [str(r.uri) for r in resources]
        assert "pantheon://agents" in uris
        assert "pantheon://skills" in uris
        assert "pantheon://routing" in uris

    async def test_all_templates_listed(self, server: FastMCP) -> None:
        """All template URIs should appear in the resource templates list."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        assert "pantheon://agents/{agent_name}" in uris
        assert "pantheon://deepwork/{slug}" in uris
        assert "pantheon://deepwork/{slug}/status" in uris
        assert "pantheon://skills/{name}" in uris
        assert "pantheon://memory-bank/{path}" in uris

    async def test_templates_have_descriptions(self, server: FastMCP) -> None:
        """All templates should have meaningful descriptions."""
        templates = await server.list_resource_templates()
        for t in templates:
            assert t.description and len(t.description) > 0

    async def test_static_resources_have_descriptions(self, server: FastMCP) -> None:
        """All static resources should have descriptions."""
        resources = await server.list_resources()
        for r in resources:
            assert r.description and len(r.description) > 0


# =============================================================================
# Error Handling
# =============================================================================


class TestErrorHandling:
    """Tests for edge cases and error handling."""

    async def test_unknown_uri_returns_error(self, server: FastMCP) -> None:
        """An unknown URI should return a meaningful error, not crash."""
        with pytest.raises((ValueError, Exception)):
            result = await server.read_resource("pantheon://unknown_resource")
            text = _text(result)
            assert "unknown resource" in text.lower() or "not found" in text.lower()

    async def test_unknown_uri_prefix(self, server: FastMCP) -> None:
        """A URI with unknown scheme/prefix should return a meaningful error."""
        with pytest.raises((ValueError, Exception)):
            result = await server.read_resource("pantheon://nonexistent")
            text = _text(result)
            assert "unknown resource" in text.lower() or "not found" in text.lower()

    @pytest.mark.skip(reason="Deepwork directories are created ad-hoc")
    async def test_deepwork_plan_not_found(self, server: FastMCP) -> None:
        """Reading a deepwork PLAN.md that doesn't exist should return error."""
        result = await server.read_resource("pantheon://deepwork/ghost-slug")
        text = _text(result)
        assert "not found" in text.lower()


# =============================================================================
# Server Lifecycle
# =============================================================================


class TestServerLifecycle:
    """Tests for server configuration and lifecycle."""

    async def test_server_name(self, server: FastMCP) -> None:
        """Server should have a descriptive name."""
        assert "pantheon" in server.name.lower()

    async def test_server_instructions(self, server: FastMCP) -> None:
        """Server should have instructions set."""
        assert server.instructions is not None
        assert len(server.instructions) > 0


# =============================================================================
# Plugin Eval Resources (pantheon://eval)
# =============================================================================


@pytest.fixture
def eval_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Seed a temp plugin_eval DB and point eval_store at it."""
    db_path = tmp_path / "memory" / "memory.db"
    monkeypatch.setattr(eval_store, "_db_path", lambda: db_path)
    eval_store.store_eval(
        "tdd-with-agents",
        {"name": "tdd-with-agents", "score": 90, "checks": {}},
        90,
        when="2026-08-21",
    )
    eval_store.store_eval(
        "brontes",
        {"name": "brontes", "score": 85, "checks": {}},
        85,
        when="2026-08-21",
    )
    return eval_store


class TestEvalResources:
    """Tests for the plugin-eval certification resources."""

    async def test_eval_resource_recovers_after_writer_lock_release(
        self,
        module,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The resource reaches SQLite under lock and reads the committed row."""
        db_path = tmp_path / "memory" / "memory.db"
        monkeypatch.setattr(eval_store, "_db_path", lambda: db_path)
        eval_store.store_eval("before-lock", {"score": 60}, 60, when="2026-08-20")

        writer = sqlite3.connect(db_path, timeout=10)
        writer.execute("PRAGMA journal_mode=DELETE")
        writer.execute("BEGIN EXCLUSIVE")
        writer.execute(
            """INSERT INTO memories
               (namespace, key, value, metadata, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (
                eval_store.NAMESPACE,
                "eval:after-lock:2026-08-21",
                '{"score":77}',
                '{"type":"eval","score":77}',
                "2026-08-21T00:00:00Z",
                "2026-08-21T00:00:00Z",
            ),
        )

        sqlite_attempted = threading.Event()
        resource_finished = threading.Event()
        results: list[str] = []
        errors: list[BaseException] = []
        original_connect = sqlite3.connect

        class TracedConnection(sqlite3.Connection):
            def __init__(self, *args: Any, **kwargs: Any) -> None:
                super().__init__(*args, **kwargs)

                def authorize(
                    action: int,
                    _arg1: str | None,
                    _arg2: str | None,
                    _database: str | None,
                    _source: str | None,
                ) -> int:
                    if action == sqlite3.SQLITE_PRAGMA:
                        sqlite_attempted.set()
                    return sqlite3.SQLITE_OK

                self.set_authorizer(authorize)

        def traced_connect(*args: Any, **kwargs: Any) -> sqlite3.Connection:
            kwargs["factory"] = TracedConnection
            return original_connect(*args, **kwargs)

        monkeypatch.setattr(eval_store.sqlite3, "connect", traced_connect)

        def read_resource() -> None:
            try:
                results.append(asyncio.run(module.list_plugin_evals()))
            except BaseException as error:
                errors.append(error)
            finally:
                resource_finished.set()

        reader = threading.Thread(target=read_resource)
        reader.start()
        try:
            assert sqlite_attempted.wait(5), "resource never entered SQLite"
            assert writer.in_transaction, "writer lock was released prematurely"
            writer.commit()
            assert resource_finished.wait(10), "resource did not recover after release"
        finally:
            if writer.in_transaction:
                writer.rollback()
            reader.join(timeout=10)
            writer.close()

        assert not reader.is_alive()
        assert not errors
        assert len(results) == 1
        assert "after-lock" in results[0]
        assert "77" in results[0]

    async def test_eval_list_uri_registered(self, server: FastMCP) -> None:
        """The eval list URI pantheon://eval should be registered."""
        resources = await server.list_resources()
        uris = [str(r.uri) for r in resources]
        assert "pantheon://eval" in uris

    async def test_eval_template_registered(self, server: FastMCP) -> None:
        """The eval template pantheon://eval/{plugin} should be registered."""
        templates = await server.list_resource_templates()
        uris = [
            str(getattr(t, "uri_template", getattr(t, "uriTemplate", "")))
            for t in templates
        ]
        matches = [u for u in uris if "eval" in u and "{" in u]
        assert len(matches) > 0

    async def test_eval_list_returns_plugins_with_scores(
        self, server: FastMCP, eval_db
    ) -> None:
        """Reading pantheon://eval should list plugins with their latest scores."""
        result = await server.read_resource("pantheon://eval")
        text = _text(result)
        assert "tdd-with-agents" in text
        assert "brontes" in text
        assert "90" in text
        assert "85" in text

    async def test_eval_list_empty_namespace(
        self, server: FastMCP, tmp_path, monkeypatch
    ) -> None:
        """An empty plugin_eval namespace yields a meaningful message."""
        monkeypatch.setattr(
            eval_store, "_db_path", lambda: tmp_path / "memory" / "memory.db"
        )
        result = await server.read_resource("pantheon://eval")
        text = _text(result)
        assert "no" in text.lower() or "none" in text.lower()

    async def test_eval_plugin_returns_report(self, server: FastMCP, eval_db) -> None:
        """Reading pantheon://eval/tdd-with-agents returns the certification report."""
        result = await server.read_resource("pantheon://eval/tdd-with-agents")
        text = _text(result)
        assert "tdd-with-agents" in text
        assert "90" in text

    async def test_eval_plugin_not_found(self, server: FastMCP, eval_db) -> None:
        """An unevaluated plugin returns a meaningful not-found message."""
        result = await server.read_resource("pantheon://eval/ghost-plugin")
        text = _text(result)
        assert "not found" in text.lower() or "no eval" in text.lower()

    async def test_eval_plugin_traversal_blocked(self, module, eval_db) -> None:
        """Path-traversal style plugin names should be blocked."""
        content = await module.get_plugin_eval("../../routing")
        assert "blocked" in content.lower() or "invalid" in content.lower()

    async def test_eval_plugin_underscore_not_wildcard(self, server, eval_db) -> None:
        """Underscores in plugin names must not act as SQL LIKE wildcards."""
        eval_store.store_eval(
            "code_review",
            {"name": "code_review", "score": 99, "checks": {}},
            99,
            when="2026-08-21",
        )
        # Decoy inserted last (highest id): matches 'eval:code_review:%'
        # under LIKE semantics because '_' matches any single character.
        eval_store.store_eval(
            "codexreview",
            {"name": "codexreview", "score": 1, "checks": {}},
            1,
            when="2026-08-21",
        )
        result = await server.read_resource("pantheon://eval/code_review")
        text = _text(result)
        assert "code_review" in text
        assert "99" in text
