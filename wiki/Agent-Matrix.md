# Matriz de Capacidades dos Agentes

Esta tabela consolida o que cada agente pode e não pode fazer dentro do OpenCode.

| Agente | Domínio Principal | Edit Code? | Bash / Shell? | Quando Chamar? |
|---|---|:---:|:---:|---|
| **@zeus** | Orquestração & Coordenação | ❌ `deny` | ❌ `deny` | Para tarefas multi-etapa, features completas e roteamento. |
| **@athena** | Arquitetura & Deepwork | ❌ `deny` | ❌ `deny` | Para planejar arquitetura antes de escrever código (`/plan`). |
| **@apollo** | Batedor Investigativo | ❌ `deny` | ❌ `deny` | Para pesquisar código e referências sem alterar nada. |
| **@brontes** | Backend & APIs | ✅ `allow` | ✅ `allow` | Endpoints REST, regras de negócio, testes unitários backend. |
| **@aphrodite** | Frontend & UI/UX | ✅ `allow` | ✅ `allow` | Componentes React/Next, Tailwind, acessibilidade WCAG. |
| **@demeter** | Banco de Dados & SQL | ✅ `allow` | ✅ `allow` | Migrations (Alembic/Prisma), schemas e otimização de queries. |
| **@themis** | Auditoria & Segurança | ❌ `deny` | ✅ `allow` | Revisão de código, linters, checagem de segredos e conformidade. |
| **@iris** | Git, Releases & Memory Bank | ❌ `deny` | ⚠️ `git`/`gh` | Abertura de PRs, tags, releases e custódia do Memory Bank/ADRs. |

Workers efêmeros (`hotfix`, `infra-ci`, `ai-pipeline`, `observability`, `geospatial`, `memory-adr`, `memory-consolidate`) não são agentes registrados: são sessões descartáveis criadas pelo orquestrador para fatias isoladas, com o papel e as permissões do agente base correspondente.
