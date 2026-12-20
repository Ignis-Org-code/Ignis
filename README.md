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
cp apps/api/.env.example apps/api/.env   # Windows PowerShell: Copy-Item apps/api/.env.example apps/api/.env
# preencha SESSION_SECRET em apps/api/.env (o próprio arquivo mostra como gerar)
npm run dev        # API em http://localhost:3000 e web em http://localhost:5173
```

Só um dos dois: `npm run dev:api` ou `npm run dev:web`.

## Banco de dados

Postgres, com schema em `apps/api/src/db/schema.ts` (Drizzle) e migrações SQL em `apps/api/migrations/`.

- **Local (padrão):** sem `DATABASE_URL`, a API usa PGlite (Postgres em WebAssembly) em `apps/api/.data/pglite`. Não precisa instalar nada. O `npm run dev` aplica as migrações pendentes ao subir.
- **Supabase / Postgres:** coloque a connection string em `DATABASE_URL`. Nesse caso as migrações **não** rodam sozinhas: use `npm run db:migrate -w @ignis/api`.

| Comando (`npm run <cmd> -w @ignis/api`) | O que faz                                                                              |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| `db:status`                             | Lista as migrações e quais estão aplicadas                                             |
| `db:migrate`                            | Aplica as pendentes                                                                    |
| `db:rollback` (`-- 3` para várias)      | Desfaz a última (ou as N últimas)                                                      |
| `db:seed`                               | Insere os dados de exemplo (empresa `acme`, usuária `ana.souza@acme.com`); não duplica |
| `db:reset`                              | Desfaz tudo, migra e insere os dados de exemplo                                        |
| `db:generate -- --name <nome>`          | Gera uma migração nova a partir do `schema.ts`                                         |

Com PGlite, pare o `npm run dev` antes desses comandos: só um processo por vez abre o banco local.

**Mudando o schema:** edite `schema.ts`, rode `db:generate`, revise o SQL gerado e escreva o `NNNN_nome.down.sql` correspondente (o teste `db.test.ts` falha se faltar). O CI aplica, desfaz e reaplica todas as migrações num banco limpo.

## Autenticação

E-mail + senha, sessão em cookie `HttpOnly` assinado (7 dias). Senha com hash scrypt. Cada cadastro cria o próprio workspace; o e-mail é único no produto.

| Rota                | O que faz                                                       |
| ------------------- | --------------------------------------------------------------- |
| `POST /auth/signup` | `{ email, password (min. 8), name? }` → 201 e cookie de sessão  |
| `POST /auth/login`  | `{ email, password }` → 200 e cookie; 401 `invalid_credentials` |
| `POST /auth/logout` | limpa o cookie                                                  |
| `GET /auth/me`      | usuário atual; 401 sem sessão                                   |

### Reuniões (todas exigem sessão; reunião de outro usuário responde 404)

| Rota                     | O que faz                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| `POST /meetings`         | `{ consent: true, title?, meetingLang? }` → 201, status `live`. Sem `consent: true`, 400 |
| `GET /meetings`          | lista do usuário, mais recente primeiro (com `hintCount`)                                |
| `GET /meetings/:id`      | detalhe: segmentos, hints, traduções, resumo e melhorias                                 |
| `POST /meetings/:id/end` | `live` → `processing`, grava duração; 409 se já encerrada                                |
| `DELETE /meetings/:id`   | apaga a reunião e tudo que depende dela (LGPD); 204                                      |

Rotas protegidas usam `preHandler: app.requireAuth`. Usuário de exemplo (só dev, após `db:seed`): `ana.souza@acme.com` / `ignis-demo-123`. Login com Google ainda não implementado.

### Reunião ao vivo, hints e resumo

- **Socket:** `GET /ws/meetings/:id` (`Origin` igual ao `WEB_ORIGIN`; autenticação por cookie de sessão ou, em produção, por ticket de uso único em `?token=`: veja "Vercel + Render"). O front manda áudio PCM 16 kHz em frames binários (`[canal: 0 = eu, 1 = outros][PCM]`) e `{"type":"meeting.end"|"hint.request"|"hint.accept"|"translation.start"|"translation.stop"}`; recebe `ready`, `segment.partial`, `segment.final`, `speaker.merged`, `hint.started`, `hint.result`, `translation.state`, `translation.partial`, `translation.final`, `meeting.ended` e `error`. Cada fala final é salva em `segments`.
- **STT:** `STT_PROVIDER=elevenlabs` (Scribe v2 Realtime, uma conexão por canal) com `STT_API_KEY` (a chave secreta `sk_…`). `fake` repete uma transcrição fixa, sem rede.
  - **Modelo e vozes:** `STT_MODEL` (`scribe_v2_realtime`, padrão, ou `scribe_v3_live`). Só o `scribe_v3_live` separa as vozes (`STT_DIARIZE=true`): no canal "outros" cada final sai com `speaker_0`, `speaker_1`… (a API segura cada fala até chegar o rótulo definitivo, no máximo 1 s). Com o v2, `STT_DIARIZE=true` é erro de configuração; com `fake`, o STT simula duas vozes para desenvolver sem chave.
  - **Conferir um modelo:** `npm run check:stt -w @ignis/api -- --model scribe_v3_live --diarize --lang pt a.wav b.wav` toca os WAV (16 kHz, mono) pelo provedor real e mostra falas, vozes e tempos. Imprime o texto no terminal: use só áudio que possa ser enviado ao provedor.
- **Hints:** o detector (`ai/stutter.ts`: pausa ≥ 1,2 s no meio da frase ou preenchimento + silêncio ≥ 0,8 s) ou `hint.request` chamam o modelo rápido com o último minuto de conversa. Sem `ANTHROPIC_API_KEY`, os hints ficam desligados.
- **Tradução ao vivo:** desligada por padrão (`FEATURE_LIVE_TRANSLATION=true` libera; precisa de `ANTHROPIC_API_KEY` ou `LLM_PROVIDER=fake`). Com a tradução ligada na reunião, o tradutor (`ai/translate.ts`) chama o modelo rápido enquanto a pessoa fala: no máximo uma chamada por vez em cada fala, com 800 ms ou mais entre elas. Frase terminada é travada e não muda mais. Cada fala confirmada vira uma linha em `translations`. Eventos na tabela abaixo.
  - **Conferir o modelo:** `npm run check:translate -w @ignis/api` manda frases de teste (hesitação, pergunta cortada, termo técnico, injeção de instrução) e uma fala longa para o modelo real e mostra respostas e tempos. Usa a `ANTHROPIC_API_KEY` e gasta alguns centavos, no máximo. Com `-- --minutes 10 --lang pt` mede uma fala longa: p50/p95, tokens e custo por hora.
  - **Limites por reunião:** `TRANSLATION_MAX_CALLS_PER_MIN` (90) e `TRANSLATION_MAX_CALLS_PER_MEETING` (5000): ao passar, o rascunho para e só frases completas são traduzidas (por um minuto, ou até o fim da reunião). `TRANSLATION_MAX_MINUTES` (240): ao passar, a tradução desliga e não liga mais naquela reunião.
  - **Uso e latência:** chamadas, tokens, caracteres e segundos vão para `usage_events` a cada minuto e no fim (só números, nunca texto). O log `translation usage`, ao encerrar, traz os totais e p50/p95 do primeiro caractere do rascunho e da fala confirmada.
- **Sem chave nenhuma:** `STT_PROVIDER=fake`, `STT_DIARIZE=true`, `LLM_PROVIDER=fake` e `FEATURE_LIVE_TRANSLATION=true` fazem a reunião inteira funcionar com texto de exemplo (traduções saem como `[pt] …`).
- **Resumo e melhorias:** ao encerrar, um job em processo (`ai/jobs.ts`) chama o modelo mais capaz e leva a reunião para `ready` ou `failed`. Reuniões presas em `processing` por um restart são reenfileiradas no boot. `POST /meetings/:id/reprocess` tenta de novo as que falharam.
- **Quem fala:** `segment.partial` e `segment.final` trazem `speakerKey` (`"me"`, `"others:0"`, `"others:1"`… ou `null` enquanto a voz não é conhecida) e `utterance` (a fala em andamento de um canal; vozes confirmadas juntas a compartilham). Os números das vozes de "outros" seguem a ordem em que foram ouvidas e **nunca são reaproveitados**: a ElevenLabs nomeia as vozes por sessão, então depois de uma reconexão a mesma pessoa pode virar `others:2`. Quando a ElevenLabs junta duas vozes, o servidor reescreve os segmentos e envia `speaker.merged` `{ from, to }`. `GET /meetings/:id` devolve `speakerKey` em cada segmento.
- **Reconexão:** ao conectar, o servidor devolve `ready` com `elapsedMs`, `lang`, `diarization` e `translation` `{ on, direction }` (a tradução continua ligada se estava) e recarrega do banco o último minuto de fala para o contexto dos hints. Um segundo socket para a mesma reunião derruba o primeiro. Sem socket por `LIVE_GRACE_SECONDS` (padrão 120), a reunião é encerrada sozinha e vai para o resumo. Quando o ElevenLabs encerra a sessão por tempo (`session_time_limit_exceeded`), o canal reabre no próximo áudio, sem aviso.

| Evento da tradução    | Sentido  | Conteúdo                                                                                                                        |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `translation.start`   | → server | `direction`: `others_to_native` (padrão), `me_to_meeting` ou `both`                                                             |
| `translation.stop`    | → server | cancela o que está em andamento                                                                                                 |
| `translation.state`   | ← server | `on`, `direction`: resposta aos dois acima                                                                                      |
| `translation.partial` | ← server | `utterance`, `speakerKey`, `text`, `stableChars`: substitui o rascunho da fala; os primeiros `stableChars` caracteres não mudam |
| `translation.final`   | ← server | `id`, `segmentId`, `utterance`, `speakerKey`, `text`: tradução definitiva de um segmento, já salva                              |

| `error` com `code`        | Quando                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `translation_unavailable` | `translation.start` recusado. `reason`: `no_llm` (sem IA), `disabled` (flag desligada), `same_language` (reunião no idioma nativo) ou `time_limit` (tempo máximo atingido; também chega sozinho quando o tempo acaba, depois de `translation.state` com `on: false`) |
| `translation_limit`       | muitas chamadas: só frases completas por enquanto. `reason`: `per_minute` ou `per_meeting`. Quando os rascunhos voltam, chega um `translation.state`                                                                                                                 |
| `translation_failed`      | uma fala confirmada não pôde ser traduzida (`segmentId`, `utterance`); a próxima segue. Rascunho que falha não gera evento: o seguinte tenta de novo                                                                                                                 |

| Código ao fechar o socket | Significado                                             |
| ------------------------- | ------------------------------------------------------- |
| `1000`                    | encerrada (`meeting.end`)                               |
| `4404`                    | a reunião não existe ou não é sua                       |
| `4409`                    | a reunião não está `live`, ou outro socket a substituiu |
| `4410`                    | a reunião foi apagada                                   |

- **Prompts** versionados em `apps/api/prompts/`. O texto da conversa nunca vai para o log.
- **Web em dev:** acesse por `http://localhost:5173` (o `WEB_ORIGIN`); o Vite encaminha `/api` (inclusive o WebSocket) para a API.

## Variáveis de ambiente e segredos

- Todas as variáveis da API estão documentadas em `apps/api/.env.example` e são validadas na inicialização (`apps/api/src/config.ts`). Se algo estiver faltando ou inválido, a API não sobe e lista cada problema pelo nome da variável, sem mostrar valores.
- Obrigatórias: `SESSION_SECRET` sempre; `DATABASE_URL` em produção. Sem `DATABASE_URL` em desenvolvimento, a API usa PGlite local em `apps/api/.data`.
- Segredos (chave da Anthropic, chave de STT, segredo de sessão, string do banco) ficam **só na API**. O front não lê nenhum deles: o Vite só expõe ao navegador variáveis com prefixo `VITE_`, e nenhum segredo deve usar esse prefixo.
- `.env` e `.env.*` estão no `.gitignore` (menos os `.env.example`). Em produção, as variáveis vêm do painel do provedor de deploy, não de arquivo.

## Deploy da API (Docker)

A API vai para produção como imagem Docker, definida em `apps/api/Dockerfile`. O build roda **a partir da raiz** do repositório, porque o lockfile e os workspaces ficam lá:

```bash
docker build -f apps/api/Dockerfile -t ignis-api .
docker run --rm -e DATABASE_URL=... -e SESSION_SECRET=... ignis-api node dist/db/cli.js up   # migrações
docker run -p 3000:3000 -e DATABASE_URL=... -e SESSION_SECRET=... ignis-api                  # servidor
```

A imagem já define `NODE_ENV=production`, `HOST=0.0.0.0` e `PORT=3000`. O provedor pode sobrescrever `PORT`. No CI, o job `api-image` constrói a imagem, aplica as migrações num Postgres limpo e confere o `/health`.

**Render** (serviço Web, runtime Docker):

| Campo                  | Valor                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| Dockerfile Path        | `apps/api/Dockerfile`                                                                                     |
| Docker Build Context   | `.` (raiz do repositório)                                                                                 |
| Pre-Deploy Command     | `node dist/db/cli.js up` (aplica as migrações antes de cada versão nova subir)                            |
| Health Check Path      | `/health`                                                                                                 |
| Variáveis obrigatórias | `DATABASE_URL`, `SESSION_SECRET` (valor próprio de produção), `WEB_ORIGIN` (URL do front)                 |
| Plano gratuito         | `MIGRATE_ON_START=true` (o plano gratuito não tem Pre-Deploy Command; a API aplica as migrações ao subir) |
| Recomendada            | `TRUST_PROXY=true` (a API fica atrás do proxy da Render)                                                  |
| Outras                 | `ANTHROPIC_API_KEY` e as demais de `apps/api/.env.example`, quando forem usadas                           |

### Vercel + Render (sem domínio próprio)

O front fica na Vercel e a API na Render, cada um na sua URL padrão (`*.vercel.app`, `*.onrender.com`).

- **HTTP:** o front chama `/api/...` no próprio endereço e a Vercel repassa à Render, tirando o prefixo (rewrite em `apps/web/vercel.json`, issue #76). O cookie de sessão fica no endereço do front e o HTTP não precisa de CORS.
- **WebSocket:** vai direto à Render, onde o cookie não chega. Antes de cada conexão o front pede um ticket com `POST /meetings/:id/ws-token` (autenticado) e abre `wss://<api>/ws/meetings/:id?token=<ticket>`. O ticket vale 60 s, serve uma vez, e fica preso à pessoa e à reunião (outra reunião, expirado ou já usado: 401). O `Origin` continua tendo de ser igual ao `WEB_ORIGIN`, então só a URL de produção do front conecta (as URLs de preview da Vercel não).
- **`WEB_ORIGIN`:** só `esquema://host[:porta]`, sem barra no final nem caminho. Barra final é removida; caminho, query ou fragmento fazem a API recusar subir.
- **Logs:** a query string é removida das URLs registradas, para o ticket não ir para o armazenamento de logs.
- **Proxy:** com `TRUST_PROXY=true` o Fastify lê o IP e o protocolo de `X-Forwarded-*`. O cookie de sessão é `Secure` quando `NODE_ENV=production` (a imagem já define).
- **Keepalive:** a API envia um ping a cada 25 s e fecha o socket que não respondeu ao ping anterior, o que também mantém o proxy da Render de pé.
- **Render plano gratuito:** o serviço dorme quando fica ocioso e a primeira chamada demora; abra a API (`/health`) antes da demonstração.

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
