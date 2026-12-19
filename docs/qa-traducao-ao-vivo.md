# Tradução ao vivo: roteiro de QA manual

Issue #101 · Contrato: [`frontend-traducao-ao-vivo.md`](frontend-traducao-ao-vivo.md)

Os testes automáticos (`npm test -w @ignis/web`) cobrem a lógica com um WebSocket falso. Este roteiro cobre o que só aparece com pessoas, áudio e navegadores reais.

## Antes de começar

- API com `translation.*` (#93, #94) e `GET /capabilities` respondendo `liveTranslation: true`. Sem isso, só o bloco 1 pode ser feito.
- Para as vozes separadas: `STT_PROVIDER=elevenlabs`, `STT_MODEL=scribe_v3_live`, `STT_DIARIZE=true`.
- Perfil com idioma nativo **português** e reunião em **inglês**; depois o contrário.
- Duas pessoas além de você na chamada, para conferir `Participante 1` e `Participante 2`.
- Repita os blocos 1 a 5 no **Chrome** e no **Edge**.

Anote navegador, versão, data e o resultado de cada item.

## 1. Botão e disponibilidade

- [ ] Servidor sem tradução ao vivo: o botão aparece apagado e, ao clicar, mostra o motivo.
- [ ] Reunião no mesmo idioma do perfil: apagado, "não há o que traduzir".
- [ ] Com tradução disponível: clicar mostra o carregamento e só depois o botão fica em destaque.
- [ ] `Alt+T` liga e desliga, com o foco na página e com o foco no cartão flutuante.
- [ ] `Alt+Espaço` pede uma palavra. No Windows, confira se o menu da janela não abre por cima; se abrir, troque o atalho na página da sala.
- [ ] Trocar um atalho na página da sala vale na hora e continua valendo depois de recarregar.

## 2. Janela flutuante

- [ ] Ligar pelo botão do cartão aumenta a janela; desligar volta ao tamanho anterior.
- [ ] Ligar pelo atalho com o foco na página: a janela cresce no primeiro clique dentro dela.
- [ ] Fechar a janela flutuante: o painel continua no cartão dentro da página.
- [ ] Reabrir com "manter por cima" e a tradução ligada: já abre grande.
- [ ] Com a aba do Ignis em segundo plano (você na aba da chamada), o cartão continua atualizando.

## 3. Conversa com pessoas reais (microfone + aba)

- [ ] Cada fala traz o nome antes do texto; a sua aparece como "Você", no original.
- [ ] A fala em andamento aparece atenuada, vai se preenchendo e vira definitiva sem piscar nem pular.
- [ ] Duas pessoas falando em sequência viram `Participante 1` e `Participante 2`.
- [ ] Voz ainda desconhecida aparece como "…" e depois vira o nome.
- [ ] Rolar para cima para de seguir a conversa; "Ir para o fim" volta a seguir.
- [ ] "Original" mostra e esconde a fala original; a escolha continua na próxima reunião.
- [ ] Copiar uma fala e copiar tudo funcionam no cartão flutuante e no cartão da página.
- [ ] Repetir com a reunião em português e o perfil em inglês.

## 4. Interrupções

- [ ] Desligar e ligar no meio: as falas anteriores continuam na tela e as novas voltam a aparecer.
- [ ] Desligar a rede por 10 s e religar: a reunião continua e a tradução volta ligada sozinha.
- [ ] Fechar a aba no meio da reunião: em até `LIVE_GRACE_SECONDS` ela é encerrada e o relatório aparece.
- [ ] Uma tradução que falha mostra um aviso discreto e a próxima fala segue normal.

## 5. Relatório

- [ ] A transcrição mostra o falante e, embaixo, a tradução de cada fala traduzida.
- [ ] A lista de traduções mostra quem falou.

## 6. Acessibilidade

- [ ] Só com o teclado: chegar ao botão, ligar, rolar a lista, copiar e voltar ao fim, sempre com o foco visível.
- [ ] Leitor de tela (NVDA ou VoiceOver): o botão é lido como pressionado ou não; cada fala é lida **uma vez**, só quando confirmada.
- [ ] Tema claro e escuro: nomes legíveis e cada falante com a sua forma, além da cor.
- [ ] Com "reduzir movimento" no sistema, nada se anima.
