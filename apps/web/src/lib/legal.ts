// Privacy notice and pilot terms (issue E7-5), in English and Portuguese.
//
// PILOT holds the facts only the Ignis team can confirm. Any value left as null
// shows as a highlighted "[to confirm]" on the page, so a gap is visible rather
// than silently invented. Fill these in, and have the text reviewed, before the
// pilot starts. Bump `updated` whenever the text changes.
import type { Lang } from "./i18n";

export const PILOT = {
  updated: "2026-11-30", // ISO date shown as "Last updated"
  legalName: null as string | null, // e.g. "Ignis Tecnologia Ltda., CNPJ 00.000.000/0001-00"
  contactEmail: null as string | null, // e.g. "privacy@ignistalks.com"
  transcriptRetention: null as { en: string; pt: string } | null, // e.g. { en: "30 days", pt: "30 dias" }
  deleteAfterPilotDays: null as number | null, // days after the pilot ends until everything is deleted
  dataRegion: null as { en: string; pt: string } | null, // e.g. { en: "Brazil (São Paulo)", pt: "Brasil (São Paulo)" }
};

/** A piece of text, or a gap the page highlights. */
export type Part = string | { gap: true };
export type Para = Part[];
export type Section = { id: string; title: string; body: (Para | { list: Para[] })[] };

const gap = { gap: true } as const;
const v = <X>(x: X | null, f: (x: X) => string): Part => (x === null ? gap : f(x));

export function legal(lang: Lang): { title: string; intro: string; draft: string; updated: string; gapLabel: string; sections: Section[] } {
  const P = PILOT;
  const email = v(P.contactEmail, (e) => e);
  const who = v(P.legalName, (n) => n);

  if (lang === "pt") {
    return {
      title: "Privacidade e termos do piloto",
      intro: "O que o Ignis faz com seus dados durante o piloto, e as regras para usá-lo. Curto de propósito.",
      draft: "Versão do piloto",
      updated: "Atualizado em",
      gapLabel: "[a confirmar]",
      sections: [
        {
          id: "pilot",
          title: "Sobre o piloto",
          body: [
            [
              "O Ignis está em fase de piloto com a sua empresa. Algumas funções ainda estão sendo construídas, podem mudar ou ficar fora do ar, e não há garantia de disponibilidade.",
            ],
            [
              "O Ignis é uma IA. As dicas, correções e o retorno da prática podem ter erros. Use-os como apoio para aprender inglês, não como avaliação oficial.",
            ],
          ],
        },
        {
          id: "who",
          title: "Quem é responsável",
          body: [
            [
              "O Ignis é oferecido por ",
              who,
              ". Sua empresa escolheu usar o Ignis e decide quem participa do piloto; o Ignis trata os dados para prestar o serviço à sua empresa, conforme a Lei Geral de Proteção de Dados (LGPD).",
            ],
            ["Dúvidas ou pedidos sobre seus dados: ", email, "."],
          ],
        },
        {
          id: "collect",
          title: "O que coletamos",
          body: [
            {
              list: [
                ["Seu e-mail de trabalho e a empresa a que você pertence, para você entrar."],
                [
                  "A transcrição das reuniões em que o Ignis está ligado. O áudio é transcrito enquanto você fala e não é guardado: nenhuma gravação fica salva.",
                ],
                ["As dicas, traduções, o resumo e as melhorias gerados a partir dessa transcrição."],
                ["As palavras que você precisou, as correções e os relatórios gerados depois de cada reunião."],
                ["Suas respostas nos exercícios de treino."],
                ["Tema e idioma escolhidos. Ficam só no seu navegador."],
              ],
            },
          ],
        },
        {
          id: "consent",
          title: "Consentimento",
          body: [
            [
              "Antes de cada reunião o Ignis mostra um aviso de transcrição e pede o seu aceite. Sem aceite, a captura não começa, e a data do aceite fica registrada na reunião. Um indicador fica visível o tempo todo enquanto o Ignis transcreve, e você pode encerrar quando quiser.",
            ],
          ],
        },
        {
          id: "use",
          title: "Para que usamos",
          body: [
            [
              "Só para ajudar você a falar inglês no trabalho: mostrar dicas, montar seus relatórios e preparar a prática. Não vendemos seus dados e não os usamos para publicidade.",
            ],
            ["O Ignis não é uma ferramenta para avaliar o seu desempenho no trabalho."],
          ],
        },
        {
          id: "see",
          title: "Quem vê",
          body: [
            [
              "Suas palavras, relatórios e transcrições são privados: só você os vê. Os administradores da sua empresa gerenciam membros e configurações.",
            ],
            ["Os dados ficam guardados em: ", v(P.dataRegion, (r) => r.pt), "."],
          ],
        },
        {
          id: "keep",
          title: "Por quanto tempo guardamos",
          body: [
            {
              list: [
                ["Relatórios: 30 dias."],
                ["Áudio: não é guardado."],
                ["Transcrições: ", v(P.transcriptRetention, (r) => r.pt), "."],
                ["Quando o piloto termina, apagamos tudo em até ", v(P.deleteAfterPilotDays, (d) => `${d} dias`), "."],
              ],
            },
          ],
        },
        {
          id: "rights",
          title: "Seus direitos",
          body: [
            [
              "Pela LGPD, você pode pedir para ver, corrigir, exportar ou apagar seus dados, e saber com quem eles são compartilhados. Escreva para ",
              email,
              ". Você também pode deixar o piloto a qualquer momento.",
            ],
            [
              "Você mesmo pode apagar qualquer reunião: abra o relatório dela e use “Apagar esta reunião”. A transcrição, as dicas, traduções, o resumo e as melhorias são apagados de vez.",
            ],
          ],
        },
        {
          id: "rules",
          title: "Regras de uso",
          body: [
            {
              list: [
                ["Avise as outras pessoas da reunião que o Ignis está ligado, antes de começar."],
                [
                  "Não use o Ignis em conversas que você não tem permissão para gravar, ou que tenham informações que sua empresa não permite compartilhar.",
                ],
                ["Use sua própria conta. Não compartilhe o código de acesso."],
              ],
            },
          ],
        },
        {
          id: "changes",
          title: "Mudanças",
          body: [["Se este texto mudar durante o piloto, a data acima muda e avisamos você no app antes de a mudança valer."]],
        },
      ],
    };
  }

  return {
    title: "Privacy and pilot terms",
    intro: "What Ignis does with your data during the pilot, and the rules for using it. Short on purpose.",
    draft: "Pilot version",
    updated: "Last updated",
    gapLabel: "[to confirm]",
    sections: [
      {
        id: "pilot",
        title: "About the pilot",
        body: [
          [
            "Ignis is in a pilot with your company. Some features are still being built, may change or be unavailable, and there's no guaranteed uptime.",
          ],
          [
            "Ignis is an AI. Hints, corrections and practice feedback can be wrong. Use them as help with learning English, not as an official assessment.",
          ],
        ],
      },
      {
        id: "who",
        title: "Who is responsible",
        body: [
          [
            "Ignis is provided by ",
            who,
            ". Your company chose to use Ignis and decides who takes part in the pilot; Ignis handles data to provide the service to your company, under Brazil's General Data Protection Law (LGPD).",
          ],
          ["Questions or requests about your data: ", email, "."],
        ],
      },
      {
        id: "collect",
        title: "What we collect",
        body: [
          {
            list: [
              ["Your work email and which company you belong to, so you can sign in."],
              ["The transcript of meetings where Ignis is on. Audio is transcribed as you speak and is not stored: no recording is kept."],
              ["The hints, translations, summary and improvements made from that transcript."],
              ["The words you needed, the corrections, and the reports made after each meeting."],
              ["Your answers in training exercises."],
              ["Your theme and language choice. These stay in your browser."],
            ],
          },
        ],
      },
      {
        id: "consent",
        title: "Consent",
        body: [
          [
            "Before each meeting Ignis shows a transcription notice and asks for your consent. Without it, capture doesn't start, and the time you agreed is saved with the meeting. An indicator stays visible the whole time Ignis is transcribing, and you can end it whenever you want.",
          ],
        ],
      },
      {
        id: "use",
        title: "What we use it for",
        body: [
          [
            "Only to help you speak English at work: showing hints, building your reports and preparing practice. We don't sell your data or use it for advertising.",
          ],
          ["Ignis is not a tool for rating your performance at work."],
        ],
      },
      {
        id: "see",
        title: "Who sees it",
        body: [
          ["Your words, reports and transcripts are private: only you see them. Your company's admins manage members and settings."],
          ["Data is stored in: ", v(P.dataRegion, (r) => r.en), "."],
        ],
      },
      {
        id: "keep",
        title: "How long we keep it",
        body: [
          {
            list: [
              ["Reports: 30 days."],
              ["Audio: not stored."],
              ["Transcripts: ", v(P.transcriptRetention, (r) => r.en), "."],
              ["When the pilot ends, we delete everything within ", v(P.deleteAfterPilotDays, (d) => `${d} days`), "."],
            ],
          },
        ],
      },
      {
        id: "rights",
        title: "Your rights",
        body: [
          [
            "Under the LGPD you can ask to see, correct, export or delete your data, and to know who it's shared with. Write to ",
            email,
            ". You can also leave the pilot at any time.",
          ],
          [
            "You can delete any meeting yourself: open its report and use “Delete this meeting”. The transcript, hints, translations, summary and improvements are erased for good.",
          ],
        ],
      },
      {
        id: "rules",
        title: "Rules for using Ignis",
        body: [
          {
            list: [
              ["Tell the other people in a meeting that Ignis is on, before you start."],
              [
                "Don't use Ignis in conversations you aren't allowed to record, or that contain information your company doesn't allow you to share.",
              ],
              ["Use your own account. Don't share your sign-in code."],
            ],
          },
        ],
      },
      {
        id: "changes",
        title: "Changes",
        body: [["If this text changes during the pilot, the date above changes and we tell you in the app before the change applies."]],
      },
    ],
  };
}
