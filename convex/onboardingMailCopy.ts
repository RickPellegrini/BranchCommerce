import type { Infer } from "convex/values"
import type { onboardingMailKind } from "./onboardingMailSchema"
import type { Plan } from "./billingAccess"

export type MailKind = Infer<typeof onboardingMailKind>
const plans = {
  hunter: "Branch Hunter",
  gestao: "Branch Gestão",
  mentoria: "Mentoria Seller Growth",
}
const origin = "https://branchcommercehub.com"
const one = "/assinatura"
const admin = "/admin/assinaturas"
const billing = "Ver minha assinatura"
const clients = "Ver clientes"
const dashboard = "/dashboard"
const guide = "Continuar configuração"
const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
const date = (ms?: number) =>
  ms ? new Date(ms - 10800000).toISOString().slice(0, 10).split("-").reverse().join("/") : ""
export function isTeamMail(kind: MailKind) {
  return kind === "newSale" || kind === "meeting" || kind === "adminEnding"
}

// Every link leads back to the authenticated workspace. Never expose a provider checkout URL.
export function mailCopy(input: {
  kind: MailKind
  company: string
  plan?: Plan
  amountCents?: number
  startsAt?: number
  until?: number
  requestedDate?: string
}) {
  const { kind, plan, amountCents, startsAt, until } = input
  const title = plan ? plans[plan] : "Branch"
  const money =
    typeof amountCents === "number" ? "R$ " + (amountCents / 100).toFixed(2).replace(".", ",") : ""
  const open = plan === "hunter" ? "/branch-hunter" : dashboard
  const next = plan === "hunter" ? "Abrir Hunter" : "Abrir painel"
  const preferred =
    input.requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.requestedDate)
      ? input.requestedDate.split("-").reverse().join("/")
      : "uma data"
  // Strip auto-linkable punctuation from the only user-defined display text.
  const company =
    input.company
      .replace(/[^\p{L}\p{M}\p{N} &-]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100) || "Sua empresa"
  const messages: Record<MailKind, [string, string, string, string]> = {
    welcome: [
      "Boas-vindas à Branch",
      "Seu espaço de trabalho foi criado. Na página de assinatura, você pode conferir seu acesso e os planos disponíveis.",
      "Ver meu acesso",
      one,
    ],
    checkout: [
      "Sua contratação ainda está em aberto",
      "O pagamento do " +
        title +
        " ainda não foi confirmado. Se quiser continuar, confira a situação na Branch. Se já pagou, aguarde a confirmação e evite repetir o pagamento.",
      billing,
      one,
    ],
    approved:
      plan === "mentoria"
        ? [
            "Pagamento da mentoria aprovado",
            "Recebemos " +
              money +
              (startsAt
                ? ". Seu período de três meses de Hunter e Gestão começa em " + date(startsAt) + "."
                : ". Combine a data do primeiro encontro com a equipe. Os três meses de Hunter e Gestão começam na data confirmada pela Branch."),
            "Ver próximos passos",
            one,
          ]
        : [
            "Pagamento aprovado · " + title,
            "Recebemos " +
              money +
              ". " +
              (plan === "hunter"
                ? "Na página do Hunter, baixe a extensão e conecte sua conta do Mercado Livre."
                : "Abra o painel e siga os primeiros passos para conectar sua loja e configurar os custos."),
            next,
            open,
          ],
    newSale: [
      "Nova compra · " + title,
      "Pagamento de " +
        money +
        " aprovado. " +
        (plan === "mentoria" && !startsAt
          ? "Combine o início com o aluno e registre a data no painel."
          : "Confira o acesso da empresa no painel administrativo."),
      clients,
      admin,
    ],
    renewed: [
      "Renovação confirmada · " + title,
      "O pagamento de " + money + " foi aprovado. O período pago vai até " + date(until) + ".",
      billing,
      one,
    ],
    rejected: [
      "Pagamento recusado · " + title,
      "O Mercado Pago recusou uma tentativa de pagamento. Confira a situação da contratação e o meio de pagamento antes de tentar novamente.",
      billing,
      one,
    ],
    cancelled: [
      "Renovação cancelada · " + title,
      "A cobrança automática foi interrompida. Se houver período já pago, o acesso continua até o fim desse período.",
      billing,
      one,
    ],
    meeting: [
      "Solicitação de encontro da mentoria",
      "O aluno sugeriu " +
        preferred +
        " para o primeiro encontro. Combine o horário antes de confirmar o início no painel.",
      clients,
      admin,
    ],
    scheduled: [
      "Início da mentoria confirmado",
      "Seu período começa em " +
        date(startsAt) +
        " e termina em " +
        date(until) +
        ". Para preparar o primeiro encontro, confira os próximos passos na Branch.",
      "Ver minha mentoria",
      one,
    ],
    incomplete: [
      "Faltam alguns passos para configurar sua conta",
      "Sua configuração do " +
        title +
        " ainda está em andamento. Retome o checklist de onde parou.",
      guide,
      open,
    ],
    ending: [
      "A mentoria está perto do fim",
      "Seu período de mentoria termina em " +
        date(until) +
        ". Não há renovação automática. Após essa data, você pode escolher um plano para continuar usando as ferramentas.",
      billing,
      one,
    ],
    adminEnding: [
      "Mentoria perto do fim",
      "O acesso da empresa termina em " +
        date(until) +
        ". Confira os encontros restantes e organize a conclusão.",
      clients,
      admin,
    ],
    ended: [
      "Seu período de mentoria terminou",
      "A mentoria foi encerrada em " +
        date(until) +
        ", sem renovação automática. Para continuar com as ferramentas, escolha Hunter ou Gestão.",
      "Conhecer os planos",
      one,
    ],
  }
  const [subject, body, button, path] = messages[kind]
  const href = origin + path
  const text = [
    "Branch",
    company,
    subject,
    body,
    button,
    href,
    "Mensagem automática da Branch sobre sua conta.",
  ].join("\n\n")
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f6f3;padding:24px 12px;font-family:Arial,sans-serif;color:#1d3225"><div style="max-width:530px;margin:auto;background:#fff;border-radius:14px;overflow:hidden"><div style="padding:18px 26px;color:#c8ed95;background:#1c3024;font-weight:bold;font-size:23px">branch.</div><div style="padding:26px"><div style="font-size:14px;color:#4a6851">${escape(company)}</div><h1 style="font-size:23px;line-height:1.25">${escape(subject)}</h1><p style="font-size:16px;line-height:1.55">${escape(body)}</p><p style="margin:24px 0"><a href="${href}" style="display:inline-block;padding:13px 18px;border-radius:8px;text-decoration:none;background:#36662c;color:#fff;font-weight:bold">${escape(button)}</a></p><small style="color:#587060">Mensagem automática da Branch sobre sua conta.</small></div></div></body></html>`
  return { subject, text, html }
}
