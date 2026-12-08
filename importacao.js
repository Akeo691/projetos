// Decide a qual cliente e a qual caminho pertence cada arquivo arrastado ou escolhido.
// Puro: sem tela e sem servidor. Testes em testes/importacao.test.js.

const LIXO = /^(thumbs\.db|desktop\.ini|\.ds_store)$|^~\$|\.tmp$/i;
// Só nome exato (sem acento e maiúscula): um cliente chamado "Assinados Ana" não é subpasta.
const SUBPASTAS = new Set(["assinados", "declaracoes para assinar", "declaraoes para assinar"]);

const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const subpastaConhecida = (nome) => SUBPASTAS.has(semAcento(nome).trim());
const temSubpastaConhecida = (itens) => itens.some((i) => i.partes.length > 2 && subpastaConhecida(i.partes[1]));
export const ehLixo = (nome) => LIXO.test(nome);

/**
 * itens: [{ file, partes }], onde partes é o caminho dividido em pastas ("Ana/Docs/RG.pdf" → ["Ana", "Docs", "RG.pdf"]).
 * contexto:
 *   { cliente: "Ana" }            página do cliente: se soltou a pasta do próprio cliente, tira o primeiro nível
 *   { umClientePorPasta: bool }   importação geral: cada pasta é um cliente, ou é uma "Meus Projetos" com vários
 * Devolve { grupos: [{ nome, itens }], ignorados } — ignorados = arquivos de lixo ou fora de pasta de cliente.
 */
export function classificar(itens, contexto) {
  const uteis = itens.filter((i) => !ehLixo(i.partes.at(-1)));
  let ignorados = itens.length - uteis.length;

  if (contexto.cliente != null) {
    const ajustados = uteis.map((i) => {
      if (i.partes.length < 2) return i;
      const raiz = i.partes[0];
      const irmaos = uteis.filter((x) => x.partes[0] === raiz);
      const ehOCliente = !subpastaConhecida(raiz) &&
        (semAcento(raiz) === semAcento(contexto.cliente) || temSubpastaConhecida(irmaos));
      return ehOCliente ? { file: i.file, partes: i.partes.slice(1) } : i;
    });
    return { grupos: ajustados.length ? [{ nome: contexto.cliente, itens: ajustados }] : [], ignorados };
  }

  const raizes = new Map();
  for (const i of uteis) {
    if (i.partes.length < 2) { ignorados++; continue; }
    if (!raizes.has(i.partes[0])) raizes.set(i.partes[0], []);
    raizes.get(i.partes[0]).push(i);
  }
  const clientes = new Map();
  const por = (nome, item, partes) => {
    if (!clientes.has(nome)) clientes.set(nome, []);
    clientes.get(nome).push({ file: item.file, partes });
  };
  for (const [raiz, lista] of raizes) {
    // Arquivos soltos não decidem: a "Nova pasta" real reúne 5 clientes e tem 20 arquivos soltos.
    // Se errar, a caixa "cada pasta é um cliente" corrige na tela de confirmação.
    const variosClientes = !contexto.umClientePorPasta && !temSubpastaConhecida(lista) && lista.some((i) => i.partes.length > 2);
    for (const i of lista) {
      if (!variosClientes) por(raiz, i, i.partes.slice(1));
      else if (i.partes.length > 2) por(i.partes[1], i, i.partes.slice(2));
      else ignorados++;
    }
  }
  return { grupos: [...clientes].map(([nome, lista]) => ({ nome, itens: lista })), ignorados };
}
