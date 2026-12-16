# Patent AI Summary Platform

A Claude plugin that ships one skill, `patent-ai-summary-platform`: a portable blueprint for building a
service that searches an institution's patent portfolio, writes AI summaries grounded in the patent text,
scores commercialization potential and technology readiness (TRL), matches likely regulations, and
publishes the results as web pages, two-page PDF reports and, optionally, MCP tools.

The blueprint is distilled from a production service run by the Korea Agriculture Technology Promotion
Agency (KOAT) for agri-food patents held by national research institutes, but nothing in it is tied to a
framework, runtime, database, patent office or model vendor. When porting, you change five things —
applicant scope, domain keyword dictionary, scoring rubric, regulation domains and branding — and bind
the stack (patent office API, LLM, store, runtime, PDF renderer) through the adapters it describes.

## What it does and does not do

- **Contents:** Markdown guidance (`SKILL.md` and `references/`) plus two reference screenshots.
- **No code runs.** The plugin has no hooks, commands, agents, MCP servers or scripts.
- **No data leaves your machine because of this plugin.** It makes no network requests, reads no
  credentials and collects no personal information. Any patent office or LLM API you wire up while
  following the blueprint is your own choice and configuration.

## Install

```bash
/plugin marketplace add kimjs3176-prog/patent-summary-wizard
```

```bash
/plugin install patent-ai-summary-platform@patent-summary-wizard
```

Claude loads the skill automatically for requests such as "build an AI patent summary service for our
institute's patents" or "port this to USPTO and a Node backend". You can also call it directly as
`/patent-ai-summary-platform`.

## Example prompts

- "Set up a patent summary service scoped to the Korea Institute of Ocean Science & Technology, with
  keyword categories material / process / sea area / effect, KIPRIS as the source and a Node backend."
- "Our scores change between the list page and the PDF — apply the score-lock rule."
- "Port the regulation matcher to a jurisdiction without an open statute API."

## Contents

```text
skills/patent-ai-summary-platform/
├── SKILL.md                 porting checklist and hard rules
├── README.md                Korean overview of the reference service
├── assets/                  screenshots of the reference service
└── references/
    ├── domain-config.md     per-institution configuration surface
    ├── pipeline.md          endpoint contracts and prompt rules
    ├── scoring.md           commercialization / TRL rubric
    ├── mcp.md               exposing the endpoints as MCP tools
    └── stack-adapters.md    binding to a concrete runtime, office API, LLM and PDF renderer
```

## 한국어 안내

농업 국가연구기관 보유 특허를 AI로 검색·요약·사업화 평가·규제 분석하는 한국농업기술진흥원 서비스의 설계를
어느 기관·분야·기술 스택에도 옮길 수 있게 정리한 스킬입니다. 플러그인은 문서만 담고 있으며 코드를 실행하거나
외부로 데이터를 보내지 않습니다.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
