# Third-party notices

AIgile Proof includes material adapted from the projects below. Their licences
apply to that material. AIgile Proof is not affiliated with, endorsed by or
certified by either project or its owners.

## BMAD-METHOD

- Source: https://github.com/bmad-code-org/BMAD-METHOD
- Used for: the Agile role definitions, tasks, templates, checklists, data files,
  team definitions, and prose workflows adapted from BMAD-METHOD under `core/`
  (including files without an inline file header as well as those marked
  "Adapted from BMAD-METHOD" or "BMAD-style"), and the generated copies of those
  files in `plugin/`, `copilot-plugin/`, `.github/`, `.aigile-proof-core/`, and
  `dist/`.
- Original AIgile Proof components (Apache-2.0, not derived from BMAD-METHOD):
  the proof gate and audit CLI (`tools/proof/*`), GitHub Action (`action.yml`),
  deterministic workflow scheduler (`tools/shared/workflow*.js`,
  `core/workflows/deterministic/*`), three-host managed installer and doctor
  (`tools/shared/{managed-install,client-assets,doctor}.js`), acceptance skill
  (`core/skills/aigile-proof-acceptance/SKILL.md`), and test suite (`tools/tests/*`).
- Trademarks: BMad™, BMad Method™ and BMad Core™ are trademarks of BMad Code,
  LLC. They are used here only to describe where material came from.

```text
MIT License

Copyright (c) 2025 BMad Code, LLC

This project incorporates contributions from the open source community.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## GitHub awesome-copilot

- Source: https://github.com/github/awesome-copilot
- Used for (adapted, with local changes):
  - `core/prompts/architecture-blueprint-generator.prompt.md` and `core/prompts/architecture/architecture-blueprint-generator.prompt.md`
  - `core/prompts/copilot-instructions-blueprint-generator.prompt.md`
  - `core/prompts/create-implementation-plan.prompt.md`
  - `core/prompts/create-oo-component-documentation.prompt.md`
  - `core/prompts/java-junit.prompt.md` and `core/prompts/java/java-junit.prompt.md`
  - `core/instructions/csharp.instructions.md`, `core/instructions/dotnet/csharp.instructions.md`
  - `core/instructions/java.instructions.md`, `core/instructions/java/java.instructions.md`
  - `core/instructions/spring-boot.instructions.md`, `core/instructions/java/spring-boot.instructions.md`
  - `core/agents/code-tour.agent.md`
  - `core/agents/expert-react-frontend-engineer.agent.md`
  - the generated copies of these files

```text
MIT License

Copyright GitHub, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
