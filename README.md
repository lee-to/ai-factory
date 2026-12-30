<p align="center">
  <a href="https://www.npmjs.com/package/ai-factory">
    <img src="https://img.shields.io/npm/v/ai-factory?label=version" alt="Version" />
  </a>
  <a href="https://aif.cutcode.dev/">
    <img src="https://img.shields.io/badge/official%20site-aif.cutcode.dev-0ea5e9" alt="Official Site" />
  </a>
  <a href="https://github.com/lee-to/ai-factory/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/lee-to/ai-factory/ci.yml?branch=2.x&label=tests" alt="Tests" />
  </a>
</p>

![logo](https://github.com/lee-to/ai-factory/blob/2.x/art/aif1.jpg)

# AI Factory

> **Stop configuring. Start building.**

You want to build with AI, but setting up the right context, prompts, and workflows takes time. AI Factory handles all of that so you can focus on what matters — shipping quality code.

**One command. Full AI-powered development environment.**

```bash
ai-factory init
```

---

## Why AI Factory?

- **Zero configuration** — installs relevant skills, configures integrations
- **Best practices built-in** — logging, commits, code review, all following industry standards
- **Spec-driven development** — AI follows plans, not random exploration. Predictable, resumable, reviewable
- **Community skills** — leverage [skills.sh](https://skills.sh) ecosystem or generate custom skills
- **Stack-agnostic** — works with any language, framework, or platform
- **Multi-agent support** — Claude Code, Cursor, Devin CLI, Devin Desktop (formerly Windsurf), Roo Code, Kilo Code, Antigravity 2.0, ChatGPT CLI, OpenRouter CLI, OpenCode, Warp, Zencoder, ZCode, Codex CLI, Codex app, GitHub Copilot, Gemini CLI, Junie, Qwen Code, or [any agent](docs/getting-started.md#supported-agents)

---

## Installation

### Using npm

```bash
npm install -g ai-factory
```

### Using mise

```bash
mise use -g npm:ai-factory
```

## Quick Start

```bash
# In your project directory (interactive wizard)
ai-factory init

# Or non-interactive with flags
ai-factory init --agents claude,codex --mcp playwright,github
```

This will:
- Ask which AI agent you use (or use `--agents` flag)
- Install relevant skills (or use `--skills` flag)
- Configure MCP servers (or use `--mcp` flag)

Then open your AI agent and start working:

```
/aif
```

Codex CLI and Codex app use `$aif` style invocations after installation.

Skill migration recovery files stay local. Completed copies are cleaned up when the filesystem supports durable cleanup; otherwise they are retained with a warning. See [migration and recovery](docs/configuration.md#conflicts-and-recovery).

Need CLI flags, update/upgrade details, or extension commands? See [Getting Started](docs/getting-started.md). Need slash-command reference? See [Core Skills](docs/skills.md).

## Example Workflow

```bash
# Explore options and requirements before planning (optional)
/aif-explore Add user authentication with OAuth

# Need a strictly verified answer before changing anything?
/aif-grounded Does this repo already support OAuth providers?

# Plan a feature — creates branch, analyzes codebase, builds step-by-step plan
/aif-plan Add user authentication with OAuth

# Optionally refine the plan with deeper analysis
/aif-improve

# Execute the plan — implements tasks one by one, commits at checkpoints
/aif-implement

# Create a knowledge reference from docs AI doesn't know about
/aif-reference https://docs.example.com/api-reference --name example-api

# Fix a bug — AI learns from every fix and gets smarter over time
/aif-fix TypeError: Cannot read property 'name' of undefined

# Set up CI pipeline — GitHub Actions or GitLab CI with linting, SA, tests
/aif-ci github

# Generate project documentation — README + docs/ with topics
/aif-docs
```

See the full [Development Workflow](docs/workflow.md) with diagram and decision table.

---

## Skills only via skills.sh

<a href="https://www.skills.sh/lee-to/ai-factory">
<img src="https://img.shields.io/endpoint?url=https://www.skills.sh/api/badge/lee-to/ai-factory" alt="skills.sh" />
</a>

If you only need the `aif-*` skills without full AI-Factory setup, use:

```bash
npx skills add lee-to/ai-factory --skill '*'
```

For global skills available across projects, add `--global`:

```bash
npx skills add lee-to/ai-factory --skill '*' --global
```

See [global skills and project symlinks](docs/getting-started.md#global-skills-and-project-symlinks).

> **Disclaimer:** This installs only the skill files. CLI commands (`ai-factory init/update/upgrade`), MCP auto-configuration, agent transformers, and the interactive wizard are **not** available. For the full experience, use the [npm installation](#installation) above.

---

## Documentation

| Guide | Description |
|-------|-------------|
| [Getting Started](docs/getting-started.md) | What is AI Factory, supported agents, CLI commands |
| [Development Workflow](docs/workflow.md) | Workflow diagram, when to use `explore` vs `grounded`, spec-driven approach |
| [Domain-Driven Specifications](docs/specs.md) | Product specifications (`paths.specs`), EARS/GWT contracts, spec traceability, and drift control |
| [Research and System Analysis](docs/research.md) | Adaptive ultra research bundles with C4, ADR, dependency, and traceability views |
| [Reflex Loop](docs/loop.md) | Iterative generate → evaluate → critique → refine workflow |
| [Subagents](docs/subagents.md) | Bundled Claude, Codex, and Google Antigravity 2.0 native subagent bundles |
| [Core Skills](docs/skills.md) | All slash commands — explore, grounded, plan, fix, implement, evolve, skills-audit, docs, and more |
| [Quality Gates](docs/quality-gates.md) | Machine-readable `aif-gate-result` summaries for verify, review, security, and rules gates |
| [Skill Evolution](docs/evolve.md) | How /aif-fix patches feed into /aif-evolve to generate smarter skill rules |
| [Plan Files](docs/plan-files.md) | Plan files, self-improvement patches, skill acquisition |
| [Security](docs/security.md) | Two-level security scanning for external skills |
| [Extensions](docs/extensions.md) | Writing and installing extensions — commands, injections, MCP, agents |
| [Configuration](docs/configuration.md) | `.ai-factory.json`, MCP servers, project structure, best practices |
| [Config Reference](docs/config-reference.md) | Full `config.yaml` key reference and skill read/write matrix |
| [Instruction Manifests](docs/instruction-manifests.md) | Explicit invocation records, exact instruction bytes, load evidence, and local restoration |
| [Architecture](docs/architecture.md) | Repository layout, module boundaries, and CLI internals |

## Links
- [Official Website](https://aif.cutcode.dev) - AI Factory website
- [aif-handoff](https://github.com/lee-to/aif-handoff) - Autonomous Kanban board built on AI Factory
- If AI Factory feels too simple for your goals, try [HLV](https://github.com/lee-to/hlv)
- [skills.sh](https://skills.sh) - Skill marketplace
- [Agent Skills Spec](https://agentskills.io) - Skill specification
- [Claude Code](https://claude.ai/code) - Anthropic's AI coding agent
- [Cursor](https://cursor.com) - AI-powered code editor
- [OpenCode](https://opencode.ai) - Open-source AI coding agent
- [Roo Code](https://roocode.com) - AI coding agent for VS Code
- [Kilo Code](https://kilo.ai) - Open-source agentic coding platform
- [Devin Desktop](https://devin.ai/desktop) - AI-powered code editor by Cognition (formerly Windsurf)
- [Warp](https://www.warp.dev) - Intelligent terminal with AI agent
- [Zencoder](https://zencoder.ai) - AI coding agent for VS Code and JetBrains
- [ZCode](https://zcode.z.ai/) - AI coding agent
- [Codex CLI](https://github.com/openai/codex) - OpenAI's coding agent
- [Codex app](https://openai.com/codex/) - OpenAI's coding agent app
- [Gemini CLI](https://github.com/google-gemini/gemini-cli) - Google's coding agent
- [Antigravity](https://antigravity.dev) - AI coding agent
- [Junie](https://www.jetbrains.com/junie/) - JetBrains' AI coding agent

## License

MIT
