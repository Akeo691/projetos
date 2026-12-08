// Situação do projeto de um cliente: status, prazo e ordem na lista.
// Puro: sem tela e sem servidor. Testes em testes/situacao.test.js.
// Os rótulos se repetem em supabase/funcao-api.ts (histórico e Telegram): mude nos dois.

// A cor de cada status fica em estilo.css (.s-<status>).
export const STATUS = {
  a_fazer: "A fazer",
  andamento: "Em andamento",
  enviado: "Enviado ao banco",
  pendente: "Pendente",
  contratado: "A assinar",
  receber: "A receber",
};
const EM_ABERTO = ["a_fazer", "andamento", "enviado", "pendente"];

/**
 * dias: dias até o prazo (negativo = atrasado); null se não há prazo ou se o prazo já não vale ("A receber").
 * atrasado: o prazo passou e ainda vale.
 * emAberto: o projeto ainda não chegou a "A assinar" nem a "A receber".
 */
export function situacao(cliente, hoje = new Date()) {
  let dias = null;
  if (cliente.prazo && cliente.status !== "receber") {
    const zero = new Date(hoje); zero.setHours(0, 0, 0, 0);
    dias = Math.round((new Date(cliente.prazo + "T00:00:00") - zero) / 864e5);
  }
  return { dias, atrasado: dias != null && dias < 0, emAberto: EM_ABERTO.includes(cliente.status) };
}

// Ordem da lista: novidade, pendente, prazo mais próximo, nome.
export function comparar(a, b, hoje = new Date()) {
  const da = situacao(a, hoje).dias ?? Infinity;
  const db = situacao(b, hoje).dias ?? Infinity;
  return (!!b.novidade - !!a.novidade) ||
    ((b.status === "pendente") - (a.status === "pendente")) ||
    (da === db ? 0 : da < db ? -1 : 1) ||
    a.nome.localeCompare(b.nome, "pt-BR");
}
