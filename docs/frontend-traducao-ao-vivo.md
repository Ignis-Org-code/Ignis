# Tradução ao vivo: guia para o front

Atualizado em 2026-12-19 · Plano completo (backend, custos, riscos): [`traducao-ao-vivo.md`](traducao-ao-vivo.md) · Índice do contrato e ordem das tarefas: #89

## 1. O que construir

Quando a pessoa entra na sala e aparece o **cartão flutuante** do Ignis, ele ganha o botão **Tradução ao vivo**. Ligado, mostra a conversa traduzida em tempo real, **com o nome de quem fala antes de cada fala**:

```
Participante 1: Você pode me enviar a planilha com os números do trimestre?
Você:           Claro, eu envio amanhã de manhã.
Participante 2: Por mim está ótimo, fechamos na segunda.
Participante 1: Então vamos adiar a revisão para…   ← em andamento (atenuado)
```

O texto vai aparecendo enquanto a pessoa fala, é corrigido enquanto ela continua, e vira definitivo quando o servidor confirma a fala.

## 2. Como desenvolver sem chaves

O backend terá um caminho falso que emite **os mesmos eventos** do real:

- `STT_PROVIDER=fake` (já existe): passa a emitir duas vozes alternadas no canal "outros" (`others:0`, `others:1`) e, por um instante, falante desconhecido nos parciais.
- `LLM_PROVIDER=fake` (nova, #94): responde traduções de mentira (`[pt] …`) em streaming.

Não precisa de ElevenLabs nem de Anthropic para fazer a tela. Enquanto o backend não entrega os eventos (#91 a #94), dá para trabalhar com um servidor de mentira no teste (padrão de `socket-link.test.ts`) usando os exemplos da seção 4.

## 3. Interface

### 3.1 Botão no cartão (#97)

| Estado       | Quando                                                             | Aparência e comportamento                                  |
| ------------ | ------------------------------------------------------------------ | ---------------------------------------------------------- |
| desligada    | padrão                                                             | botão neutro, `aria-pressed="false"`                       |
| ligando      | clicou, falta o `translation.state`                                | indicador de carregamento; não permite clicar de novo      |
| ligada       | `translation.state.on === true`                                    | botão em destaque, `aria-pressed="true"`; o painel aparece |
| indisponível | `capabilities.liveTranslation` falso, ou `translation_unavailable` | desabilitado, com texto do motivo (seção 7)                |
| erro         | `translation_failed` repetido                                      | aviso discreto; segue ligada                               |

- **A verdade é o servidor.** O estado exibido vem de `translation.state` e do `ready`, nunca do clique. Se o clique falhar, o botão volta sozinho.
- **Atalho:** `Alt+T` liga e desliga (#25). `Alt+Space` continua pedindo palavra (#22). Atalhos listados na tela e configuráveis.
- **Tamanho:** a janela flutuante hoje tem 300×112. Ligada, ela cresce para mostrar as últimas falas (ex.: 380×300); desligada, volta. `Window.resizeTo` na Document Picture-in-Picture exige gesto do usuário (o clique serve): **validar no Chrome e no Edge** e ter plano B (abrir a janela já maior quando o botão for usado antes de abrir). Sem Picture-in-Picture, o painel aparece no cartão encaixado na página.

### 3.2 Painel da conversa (#98)

- Uma linha por fala: **falante + texto traduzido**. O original fica numa linha menor, alternável (só tradução / tradução + original).
- **Em andamento:** texto atenuado, que se preenche. Quando chega `stableChars`, o começo (travado) fica em tom normal e o resto atenuado.
- **Confirmada:** o texto final substitui o rascunho **sem pular na tela**. Nenhuma fala "pisca" ao ser trocada.
- **Falante desconhecido** (`speakerKey: null`): mostrar "…" e trocar pelo nome quando chegar.
- **Rolagem:** segue o fim da lista; se a pessoa rola para cima, para de seguir e aparece "ir para o fim".
- **Copiar** uma fala e copiar tudo.
- Respeitar `prefers-reduced-motion`: sem efeito de digitação.

### 3.3 Nomes e cores dos falantes (#100, fase 2 parcialmente)

| `speakerKey`                              | Nome padrão                       |
| ----------------------------------------- | --------------------------------- |
| `me`                                      | Você                              |
| `others:0`, `others:1`, …                 | Participante 1, Participante 2, … |
| `room:0`, `room:1`, … (modo sala, fase 2) | Pessoa 1, Pessoa 2, …             |

Cada falante tem cor e ícone (não só cor), com contraste ≥ 4,5:1 nos dois temas. Os nomes finais estão em aberto (ver [plano](traducao-ao-vivo.md), seção 13): mantenha-os em `i18n.ts` para trocar fácil.

## 4. Contrato (WebSocket `/ws/meetings/:id`)

Já vale o que existe hoje (`ready`, `segment.*`, `hint.*`, `meeting.ended`, `error`). Tudo abaixo é **acréscimo**; campos novos nunca quebram o que já funciona.

### Cliente → servidor

```json
{ "type": "translation.start", "direction": "others_to_native" }
{ "type": "translation.stop" }
```

`direction`: `others_to_native` (padrão: tradução do que os outros falam), `me_to_meeting` (da fala da própria pessoa) ou `both`. A primeira versão da interface só precisa do padrão.

### Servidor → cliente

```json
{ "type": "ready", "meetingId": "…", "elapsedMs": 8300, "lang": "en",
  "translation": { "on": true, "direction": "others_to_native" }, "diarization": true }

{ "type": "translation.state", "on": true, "direction": "others_to_native" }

{ "type": "segment.partial", "speaker": "others", "speakerKey": "others:1", "utterance": "u7",
  "text": "Sure, I will send" }

{ "type": "segment.final", "segment": { "id": "9f2…", "speaker": "others", "speakerKey": "others:1",
  "utterance": "u7", "text": "Sure, I will send it tomorrow.", "startMs": 41200, "endMs": 44100 } }

{ "type": "translation.partial", "utterance": "u7", "speakerKey": "others:1",
  "text": "Claro, eu envio amanhã de manhã", "stableChars": 0 }

{ "type": "translation.final", "id": "c41…", "segmentId": "9f2…", "utterance": "u7", "speakerKey": "others:1",
  "text": "Claro, eu envio amanhã de manhã." }

{ "type": "speaker.merged", "from": "others:2", "to": "others:1" }

{ "type": "error", "code": "translation_unavailable", "reason": "same_language" }
{ "type": "error", "code": "translation_failed" }
{ "type": "error", "code": "translation_limit", "reason": "per_minute" }
```

### Regras que o cliente precisa seguir

1. **`translation.partial` substitui, não acumula.** Guarde um mapa `utterance → { original, tradução, speakerKey, travado }` e troque o texto inteiro a cada evento.
2. **`stableChars`** é quantos caracteres do início de `text` já não mudam. O resto ainda pode mudar.
3. **Uma `utterance` pode terminar em mais de um `segment.final`** (duas vozes confirmadas de uma vez). Quando chegar o primeiro `segment.final`, a entrada da `utterance` vira "confirmada" e cada `translation.final` chega com o seu `segmentId`. Mostre cada segmento como uma linha.
4. **`speakerKey` pode ser `null` e pode mudar** nos parciais. Só o `segment.final` traz o falante definitivo.
5. **`speaker.merged`:** troque `from` por `to` em todas as falas já guardadas.
6. **Ordem:** use `startMs` do segmento para ordenar falas confirmadas. As em andamento ficam no fim, na ordem de chegada.
7. **Reconexão:** o estado da tradução é do servidor. Depois de reconectar, o `ready` diz se estava ligada; **não reenvie `translation.start`**. As falas já mostradas continuam na tela; o que foi dito durante a queda pode não ter tradução.
8. **Eventos desconhecidos** continuam ignorados.

### REST

- `GET /capabilities` → `{ …, "liveTranslation": boolean, "diarization": boolean }`.
- `GET /meetings/:id` → cada segmento ganha `speakerKey`; `translations` já traz `sourceSegmentId`, `sourceText`, `translatedText`, `direction`, `atMs`. O detalhe do relatório (#31) deve mostrar o falante e a tradução em cada fala.

## 5. Estado sugerido (`ignis.ts` / `live.ts`)

```ts
type Speaker = { key: string; label?: string }; // label só quando a pessoa renomear
type Turn = {
  utterance: string;
  speakerKey: string | null;
  original: string;
  translation: string;
  stableChars: number;
  status: "live" | "final";
  segmentId?: string;
  startMs?: number;
};
type LiveTranslation = { on: boolean; direction: Direction; turns: Turn[]; error: string | null };
```

Pontos de atenção:

- Atualize só o `Turn` afetado (lista grande, vários eventos por segundo): mensagens de rascunho podem chegar a ~1 por 300 ms por falante. Agrupe renders (um por quadro).
- Não use a tradução como chave `aria-live`: anuncie **só falas confirmadas**, senão o leitor de tela repete cada letra.

## 6. Erros e mensagens

| Código                                      | Mensagem sugerida (pt)                                            | O que fazer na UI             |
| ------------------------------------------- | ----------------------------------------------------------------- | ----------------------------- |
| `translation_unavailable` · `no_llm`        | "A tradução ao vivo não está ativa neste servidor."               | desabilita o botão            |
| `translation_unavailable` · `disabled`      | "A tradução ao vivo está desligada para este ambiente."           | desabilita o botão            |
| `translation_unavailable` · `same_language` | "A reunião e o seu idioma são o mesmo: não há o que traduzir."    | desabilita o botão            |
| `translation_unavailable` · `time_limit`    | "Esta reunião chegou ao tempo máximo de tradução ao vivo."        | desliga e desabilita o botão  |
| `translation_failed`                        | "Uma fala não pôde ser traduzida."                                | marca a fala; a próxima segue |
| `translation_limit`                         | "Tradução ao vivo reduzida para economizar: só frases completas." | aviso discreto, sem encerrar  |
| `stt_*`                                     | já tratados em `live-errors.ts`                                   | —                             |

## 7. Textos (pt e en) em `i18n.ts`

Propostas, ajuste ao tom do produto: `liveTranslate` ("Tradução ao vivo" / "Live translation"), `liveTranslateOn`, `liveTranslateStarting`, `liveTranslateUnavailable`, `speakerYou` ("Você" / "You"), `speakerParticipant(n)` ("Participante n" / "Participant n"), `showOriginal`, `copyTurn`, `copyAll`, `jumpToEnd`, e as mensagens da tabela acima.

## 8. Testes e QA (#101)

- **Store:** substituição de rascunho, travamento por `stableChars`, final dividido em dois segmentos, `speaker.merged`, falante `null`.
- **`live.ts` com WebSocket falso:** ligar → parciais → final; queda e volta com a tradução ligada (o `ready` restaura o estado, sem reenviar `start`).
- **Roteiro manual** (em `docs/`): duas pessoas reais em português e em inglês; microfone + aba; ligar e desligar no meio; fechar a aba e voltar; Chrome e Edge; leitor de tela; `prefers-reduced-motion`.

## 9. Ordem de trabalho sugerida

1. #99 (cliente e store, com testes) e #97 (botão), sem depender do backend real.
2. #98 (painel).
3. #101 (testes e QA) e, depois, #100 (nomes, cores, "sou eu" no modo sala).

## 10. Dúvidas para alinhar

- O cartão flutuante cabe mesmo a lista de falas, ou o painel principal fica na página da sala? Proposta: janela expansível, com o painel encaixado na página como plano B.
- O que fazer com a fala da própria pessoa: mostrar só o original ("Você: …") ou também traduzida? Proposta para a v1: só o original quando a direção for `others_to_native`.
- Nomes finais dos falantes (ver [plano](traducao-ao-vivo.md), seção 13).
