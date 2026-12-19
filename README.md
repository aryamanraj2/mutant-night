# Mutant Night

Your tests have 100% coverage. Bugs still get past them.

Mutant Night is a crew of AI agents that works overnight. It plants small bugs in a codebase, finds the ones the test suite misses, has Tirion write a test that catches each one, and keeps a test only after an independent Auditor and the SonarQube quality gate approve it. The agents only add tests. They never change production code.

A chaos agent (Insomnia) kills the crew at random all night. The crew resumes from its last saved step every time, and a hash-chained log proves it.

Built for **Night Shift** by WeMakeDevs x Sonar x Future AGI. Built with [Tirion](https://www.tirioncode.com/), runs on [Omega](https://github.com/future-agi/omega), checked by SonarQube Cloud.

> Work in progress during the hackathon (Dec 17 to 23, 2026). The full plan is in [docs/Idea.md](docs/Idea.md). Team setup steps are in [docs/SETUP.md](docs/SETUP.md).

## AI tools used

- **Tirion** (main build tool, connected to SonarQube through its MCP server). All product code is written by Tirion, mostly on Gemini models, with Claude and GitHub Copilot models as fallback profiles.
- **Claude Code** (orchestration and review only). It plans tasks, writes the prompts we hand to Tirion, and verifies results. It writes no product code. Its rules are in [CLAUDE.md](CLAUDE.md) and every prompt it wrote is in [docs/prompts](docs/prompts).
- **Omega** runs the agents. Its few model calls use GitHub Copilot; the overnight Tirion worker uses AWS Bedrock.

## License

MIT
