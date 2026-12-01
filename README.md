# Ignis

Assistente de reuniões para times globais: ajuda na hora (hints e tradução), resumo e melhorias depois da reunião, e treino com base no que a pessoa realmente falou. Escopo e decisões em `MVP_assistente_reunioes.md`.

## Estrutura

```
apps/
  web/   frontend (React 19 + Vite + TypeScript). Detalhes em apps/web/README.md
  api/   backend (Node + TypeScript + Fastify)
packages/  código compartilhado entre front e back (tipos, schemas)
```

Monorepo com npm workspaces. Um único `package-lock.json` na raiz.

## Rodar localmente

Requisito: Node 22 ou superior.

```bash
npm install
npm run dev        # API em http://localhost:3000 e web em http://localhost:5173
```

Só um dos dois: `npm run dev:api` ou `npm run dev:web`.

## Comandos

| Comando                           | O que faz                                |
| --------------------------------- | ---------------------------------------- |
| `npm run lint`                    | ESLint em todo o repositório             |
| `npm run format` / `format:check` | Prettier (escreve / só confere)          |
| `npm run typecheck`               | TypeScript em todos os workspaces        |
| `npm test`                        | Vitest em todos os workspaces            |
| `npm run build`                   | Build de produção de todos os workspaces |

O CI (`.github/workflows/ci.yml`) roda lint, formatação, typecheck, testes e build em cada PR.

## Observação para Windows

O Rollup (usado pelo Vite) é instalado na versão WebAssembly (`@rollup/wasm-node`, via `overrides` no `package.json` da raiz), porque políticas de Controle de Aplicativo do Windows podem bloquear o binário nativo.
