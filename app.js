"use strict";

// ============================ básicos ============================
const STATUS = {
  a_fazer: ["⚪", "A fazer"],
  andamento: ["🟡", "Em andamento"],
  enviado: ["🔵", "Enviado ao banco"],
  pendente: ["🔴", "Pendente"],
  contratado: ["🟢", "A assinar"],
  receber: ["💰", "A receber"],
};
const MOTIVOS = ["Falta CAF atualizado", "Falta assinatura", "Falta RG/CPF",
  "Falta comprovante de residência", "Falta documento do imóvel", "Corrigir o projeto"];
const PAPEIS = { admin: "Administrador (faz tudo)", gerente: "Gerente (vê, baixa e muda status)", leitura: "Só leitura (vê e baixa)" };
const LIMITE = 50 * 1024 * 1024;
const ESPACO = 1024 * 1024 * 1024;

const $tela = document.getElementById("tela");
const $folha = document.getElementById("folha");
const $aviso = document.getElementById("aviso");

const guardar = {
  ler(k) { try { return localStorage.getItem(k); } catch { return null; } },
  por(k, v) { try { localStorage.setItem(k, v); } catch { /* navegador sem memória */ } },
  tirar(k) { try { localStorage.removeItem(k); } catch { /* idem */ } },
};

let LINK = (location.hash.match(/k=([\w-]+)/) || [])[1];
if (!LINK) {
  LINK = guardar.ler("ultimo_link");
  if (LINK) history.replaceState(null, "", "#k=" + LINK);
}
let sessao = LINK ? guardar.ler("sessao:" + LINK) : null;

const E = { eu: null, clientes: [], espaco: 0, filtro: "", busca: "", pagina: { v: "lista" }, ocupado: false };

// cria elementos sem usar innerHTML (evita injeção de código)
function h(tag, props, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...filhos.flat().filter((f) => f != null && f !== false));
  return el;
}
const botao = (rotulo, acao, classe, props) => h("button", { type: "button", class: classe, onclick: acao, ...props }, rotulo);
const rotuloStatus = (s) => STATUS[s].join(" ");
const ehAdmin = () => E.eu?.papel === "admin";
const podeMudar = () => E.eu?.papel === "admin" || E.eu?.papel === "gerente";
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const quando = (d) => d ? new Date(d).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca";
const reais = (v) => v == null ? "" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// aceita "1.234,56", "1234.56" ou "R$ 1.234"
function lerReais(t) {
  t = String(t || "").replace(/[R$\s]/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) throw new Error("Valor inválido. Exemplo: 85.000,00");
  return n;
}
// dias até o prazo (negativo = atrasado)
function diasAte(prazo) {
  if (!prazo) return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  return Math.round((new Date(prazo + "T00:00:00") - hoje) / 864e5);
}
function selo(c) {
  const d = diasAte(c.prazo);
  if (d == null || c.status === "receber") return null;
  const t = d < 0 ? `⏰ Atrasado ${-d} dia(s)` : d === 0 ? "⏰ Vence hoje" : `⏰ ${d} dia(s)`;
  return h("span", { class: "prazo" + (d <= 3 ? " urgente" : "") }, t);
}
function tamanho(n) {
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
  return (n / 1048576).toFixed(1).replace(".", ",") + " MB";
}

let timerAviso;
function avisar(msg, ruim) {
  $aviso.textContent = msg;
  $aviso.className = ruim ? "ruim" : "";
  $aviso.hidden = false;
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => { $aviso.hidden = true; }, ruim ? 7000 : 3000);
}

async function api(acao, dados) {
  let r, j;
  try {
    r = await fetch(window.CONFIG.API_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...dados, acao, sessao }),
    });
    j = await r.json();
  } catch {
    throw new Error("Sem conexão com o servidor. Verifique a internet.");
  }
  if (!r.ok) {
    if (j.tipo === "sessao") { sessao = null; guardar.tirar("sessao:" + LINK); telaPin(); }
    const e = new Error(j.erro || j.message || "Erro " + r.status);
    e.tipo = j.tipo;
    throw e;
  }
  return j;
}
// executa uma ação mostrando o erro na tela, sem deixar clicar duas vezes
async function tentar(fn, ev) {
  const b = ev?.currentTarget;
  if (b) b.disabled = true;
  try { await fn(); }
  catch (e) { if (e.tipo !== "sessao") avisar(e.message, true); }
  finally { if (b) b.disabled = false; }
}

// troca o conteúdo da tela, ignorando partes que não se aplicam
const montar = (...partes) => $tela.replaceChildren(...partes.filter(Boolean));

// ============================ folha (janela) ============================
function abrirFolha(...conteudo) {
  $folha.replaceChildren(h("div", { role: "dialog", "aria-modal": "true" }, ...conteudo));
  $folha.hidden = false;
  $folha.querySelector("input, textarea, select")?.focus();
}
function fecharFolha() {
  if (E.ocupado) return;
  $folha.hidden = true;
  $folha.replaceChildren();
}
$folha.addEventListener("click", (e) => { if (e.target === $folha) fecharFolha(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharFolha(); });

function confirmar(titulo, textoBotao, acao) {
  abrirFolha(h("h2", null, titulo),
    h("div", { class: "folha-fim" },
      botao("Cancelar", fecharFolha),
      botao(textoBotao, (ev) => tentar(async () => { await acao(); }, ev), "pend")));
}
function perguntarTexto(titulo, valor, acao) {
  const campo = h("input", { type: "text", value: valor, maxLength: 120 });
  const salvar = (ev) => tentar(async () => { if (campo.value.trim()) await acao(campo.value.trim()); }, ev);
  campo.addEventListener("keydown", (e) => { if (e.key === "Enter") salvar(); });
  abrirFolha(h("h2", null, titulo), h("p", null, campo),
    h("div", { class: "folha-fim" }, botao("Cancelar", fecharFolha), botao("Salvar", salvar, "principal")));
  campo.focus();
}

// ============================ entrada com PIN ============================
function telaPin() {
  fecharFolha();
  if (!LINK) {
    $tela.replaceChildren(h("div", { class: "centro" }, h("h1", null, "Acesso restrito"),
      h("p", null, "Abra este sistema usando o seu link pessoal.")));
    return;
  }
  const erro = h("p", { class: "erro", role: "alert" });
  const campo = h("input", {
    type: "password", inputMode: "numeric", maxLength: 4, autocomplete: "off", "aria-label": "PIN de 4 números",
    oninput: async () => {
      campo.value = campo.value.replace(/\D/g, "");
      if (campo.value.length < 4) return;
      campo.disabled = true;
      erro.textContent = "";
      try {
        const r = await api("entrar", { link: LINK, pin: campo.value });
        sessao = r.sessao;
        guardar.por("sessao:" + LINK, sessao);
        guardar.por("ultimo_link", LINK);
        await abrir();
      } catch (e) {
        erro.textContent = e.message;
        if (e.tipo === "link") { guardar.tirar("ultimo_link"); guardar.tirar("sessao:" + LINK); return; }
        campo.disabled = false;
        campo.value = "";
        campo.focus();
      }
    },
  });
  $tela.replaceChildren(h("div", { class: "pin" }, h("h1", null, "Digite seu PIN"), campo, erro,
    h("p", { class: "suave" }, "Pedido só na primeira vez neste aparelho.")));
  campo.focus();
}
async function sair() {
  try { await api("sair"); } catch { /* sai mesmo sem internet */ }
  guardar.tirar("sessao:" + LINK);
  guardar.tirar("ultimo_link");
  sessao = null; LINK = null; E.eu = null; E.clientes = [];
  history.replaceState(null, "", location.pathname);
  telaPin();
}

// ============================ navegação ============================
function ir(v, id) {
  fecharFolha();
  history.pushState({ v, id }, "");
  E.pagina = { v, id };
  scrollTo(0, 0);
  desenhar();
}
const voltar = () => botao("← Voltar", () => history.back(), "mini");
addEventListener("popstate", (e) => {
  if (!sessao) return;
  fecharFolha();
  E.pagina = e.state || { v: "lista" };
  desenhar();
});
addEventListener("hashchange", () => location.reload());
addEventListener("beforeunload", (e) => { if (E.ocupado) e.preventDefault(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && sessao && E.eu && !E.ocupado && $folha.hidden &&
    !["importar", "avisos"].includes(E.pagina.v)) desenhar();
});

async function carregarLista() {
  const r = await api("listar");
  E.eu = r.usuario;
  E.clientes = r.clientes;
  E.espaco = r.espaco || 0;
  E.ultimoBackup = r.ultimo_backup;
}
const desenhar = () => tentar(async () => {
  const p = E.pagina;
  if (p.v === "cliente") await telaCliente(p.id);
  else if (p.v === "links" && ehAdmin()) await telaLinks();
  else if (p.v === "avisos" && ehAdmin()) await telaAvisos();
  else if (p.v === "importar" && ehAdmin()) telaImportar();
  else { await carregarLista(); telaLista(); }
});
async function abrir() {
  await carregarLista();
  E.pagina = history.state || { v: "lista" };
  await desenhar();
}

// ============================ lista de clientes ============================
function telaLista() {
  const lista = h("div");
  const filtros = h("div", { class: "filtros" });
  const pintar = () => {
    const contar = (s) => E.clientes.filter((c) => c.status === s).length;
    filtros.replaceChildren(
      botao(`Todos (${E.clientes.length})`, () => { E.filtro = ""; pintar(); }, E.filtro ? "" : "ativo"),
      ...Object.keys(STATUS).map((s) => botao(`${rotuloStatus(s)} (${contar(s)})`,
        () => { E.filtro = E.filtro === s ? "" : s; pintar(); }, E.filtro === s ? "ativo" : "")));
    const termo = semAcento(E.busca);
    const vistos = E.clientes
      .filter((c) => (!E.filtro || c.status === E.filtro) &&
        semAcento([c.nome, c.municipio, c.banco, c.linha].join(" ")).includes(termo))
      .sort((a, b) => (!!b.novidade - !!a.novidade) ||
        ((b.status === "pendente") - (a.status === "pendente")) ||
        ((diasAte(a.prazo) ?? 1e9) - (diasAte(b.prazo) ?? 1e9)) || a.nome.localeCompare(b.nome, "pt-BR"));
    lista.replaceChildren(...(vistos.length ? vistos.map(cartao)
      : [h("p", { class: "suave" }, E.clientes.length ? "Nenhum cliente com esse filtro." : "Nenhum cliente ainda.")]));
  };
  const busca = h("input", { type: "search", placeholder: "🔍 Buscar por nome, município, banco ou linha", value: E.busca,
    oninput: () => { E.busca = busca.value; pintar(); } });
  montar(
    h("header", { class: "topo" }, h("h1", null, `Clientes · ${E.eu.nome}`),
      botao("↻", () => desenhar(), "mini", { title: "Atualizar" }),
      botao("Sair", () => confirmar("Desconectar este aparelho? Será preciso o link e o PIN para voltar.", "Sair", sair), "mini")),
    ehAdmin() && h("div", { class: "barra" },
      botao("➕ Cliente", novoCliente, "principal"),
      botao("📂 Importar pastas", () => ir("importar")),
      botao("⬇ Exportar tudo", (ev) => tentar(() => exportar(), ev)),
      botao("🔗 Links", () => ir("links")),
      botao("🔔 Avisos", () => ir("avisos"))),
    ehAdmin() && resumo(),
    ehAdmin() && lembreteBackup(),
    busca, filtros, lista,
    ehAdmin() && h("p", { class: E.espaco > ESPACO * 0.9 ? "erro" : "suave" },
      `Espaço usado: ${tamanho(E.espaco)} de 1 GB (${Math.round(E.espaco / ESPACO * 100)}%)`));
  pintar();
}
// o plano grátis não tem backup automático: lembra de exportar a cada 30 dias
function lembreteBackup() {
  if (!E.clientes.length) return null;
  const dias = E.ultimoBackup ? Math.floor((Date.now() - new Date(E.ultimoBackup)) / 864e5) : null;
  if (dias != null && dias < 30) return null;
  return h("p", { class: "alerta" }, dias == null ? "⚠️ Você ainda não fez nenhuma cópia de segurança. "
    : `⚠️ Última cópia de segurança: há ${dias} dias. `, "Clique em ⬇ Exportar tudo e guarde o ZIP no seu PC ou pendrive.");
}
function resumo() {
  const soma = (f) => E.clientes.filter(f).reduce((n, c) => n + Number(c.valor || 0), 0);
  const atrasados = E.clientes.filter((c) => c.status !== "receber" && diasAte(c.prazo) < 0).length;
  return h("div", { class: "resumo" },
    h("div", null, h("small", null, "Em aberto"), reais(soma((c) => !["contratado", "receber"].includes(c.status)))),
    h("div", null, h("small", null, "A assinar"), reais(soma((c) => c.status === "contratado"))),
    h("div", null, h("small", null, "A receber"), reais(soma((c) => c.status === "receber"))),
    h("div", { class: atrasados ? "erro" : "" }, h("small", null, "Prazos atrasados"), String(atrasados)));
}
function cartao(c) {
  return h("article", { class: "cartao s-" + c.status },
    h("button", { type: "button", class: "nome", onclick: () => ir("cliente", c.id) }, c.nome, c.novidade && h("span", { class: "novo" }, "NOVO")),
    h("div", null, rotuloStatus(c.status), " ", selo(c)),
    (c.municipio || c.linha || c.valor != null) && h("div", { class: "suave" },
      [c.municipio, c.banco, c.linha, reais(c.valor)].filter(Boolean).join(" · ")),
    c.obs && h("p", { class: "obs" }, c.obs),
    h("div", { class: "barra" },
      podeMudar() && botao("🔴 Pendência", () => folhaStatus(c, "pendente"), "mini"),
      podeMudar() && botao("Status", () => folhaStatus(c), "mini"),
      botao("📁 Arquivos", () => ir("cliente", c.id), "mini")));
}
function novoCliente() {
  perguntarTexto("Nome do novo cliente", "", async (nome) => {
    const r = await api("criar_cliente", { nome });
    if (r.existia) avisar("Esse cliente já existia.");
    ir("cliente", r.cliente.id);
  });
}

// Pendência em 3 toques: botão "Pendência" → motivo → salvar
function folhaStatus(c, fixo) {
  let escolhido = fixo || c.status;
  const obs = h("textarea", { maxLength: 300, placeholder: fixo ? "O que está faltando?" : "Observação curta (opcional)",
    value: c.status === escolhido ? c.obs : "" });
  const opcoes = h("div", { class: "chips" });
  const salvar = botao(fixo ? "🔴 Salvar pendência" : "Salvar", (ev) => tentar(async () => {
    const r = await api("status", { id: c.id, status: escolhido, obs: obs.value });
    fecharFolha();
    avisar(r.avisado === false ? "Salvo ✔ (o aviso automático não saiu; avise o projetista)" : "Salvo ✔");
    await desenhar();
  }, ev), fixo ? "pend" : "principal");
  const pintar = () => {
    if (fixo) {
      opcoes.replaceChildren(...MOTIVOS.map((m) => botao(m, () => {
        const atuais = obs.value.split("; ").filter(Boolean);
        obs.value = (atuais.includes(m) ? atuais.filter((x) => x !== m) : [...atuais, m]).join("; ").slice(0, 300);
        pintar();
      }, obs.value.split("; ").includes(m) ? "ativo" : "")));
    } else {
      opcoes.replaceChildren(...Object.keys(STATUS).map((s) => botao(rotuloStatus(s), () => {
        escolhido = s;
        obs.value = s === c.status ? c.obs : "";
        pintar();
      }, s === escolhido ? "ativo" : "")));
    }
  };
  pintar();
  abrirFolha(h("h2", null, c.nome), opcoes, obs, h("div", { class: "folha-fim" }, botao("Cancelar", fecharFolha), salvar));
}

// ============================ página do cliente ============================
function categoria(nomePasta) {
  const n = semAcento(nomePasta).trim();
  if (n.startsWith("assinad")) return "assinados";
  if (n.startsWith("documento") || n.startsWith("doc pessoa") || n === "docs") return "documentos";
  if (n.startsWith("projeto") || n.startsWith("arquivo")) return "projeto";
  return "outros";
}

// Só aparecem as pastas que existem nos anexos; "" = arquivos fora de pasta
function agruparPorPasta(arquivos) {
  const grupos = new Map();
  for (const a of arquivos) {
    const pasta = a.caminho.includes("/") ? a.caminho.split("/")[0] : "";
    if (!grupos.has(pasta)) grupos.set(pasta, []);
    grupos.get(pasta).push(a);
  }
  return [...grupos].sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
}

async function telaCliente(id) {
  let r;
  try { r = await api("cliente", { id }); }
  catch (e) { if (e.tipo !== "sessao") { E.pagina = { v: "lista" }; await carregarLista(); telaLista(); } throw e; }
  const c = r.cliente;
  const blocos = agruparPorPasta(r.arquivos).map(([pasta, arqs]) => {
    const prefixo = pasta ? [pasta] : [];
    const enviar = (itens) => importar([{ cliente: c, itens: itens.map((i) => ({ file: i.file, partes: [...prefixo, ...i.partes] })) }]);
    const bloco = h("section", { class: "pasta" },
      h("div", { class: "titulo" }, h("h2", null, `${pasta ? "📁 " + pasta : "📄 Arquivos"} (${arqs.length})`),
        ehAdmin() && botao("➕ Adicionar", () => escolher(false, enviar), "mini")),
      arqs.map((a) => linhaArquivo(a, pasta)));
    if (ehAdmin()) alvoDeSoltar(bloco, enviar);
    return bloco;
  });
  if (!blocos.length) blocos.push(h("p", { class: "suave" }, "Nenhum arquivo anexado."));

  const anexar = (itens) => importar([{ cliente: c, itens: ajustarParaCliente(itens, c.nome) }]);
  const zona = ehAdmin() && h("div", { class: "soltar" },
    h("p", null, "Arraste aqui arquivos ou pastas deste cliente"),
    h("div", { class: "barra" },
      botao("➕ Anexar arquivos", () => escolher(false, anexar), "mini"),
      botao("📂 Anexar pasta", () => escolher(true, anexar), "mini")));
  if (zona) alvoDeSoltar(zona, anexar);

  montar(
    h("header", { class: "topo" }, voltar(), h("h1", null, c.nome), botao("↻", () => desenhar(), "mini", { title: "Atualizar" })),
    h("div", { class: "cartao s-" + c.status },
      h("strong", null, rotuloStatus(c.status)), " ", selo(c),
      c.obs && h("p", { class: "obs" }, c.obs),
      podeMudar() && h("div", { class: "barra" },
        botao("🔴 Pendência", () => folhaStatus(c, "pendente")),
        botao("Mudar status", () => folhaStatus(c)))),
    blocoDados(c),
    r.arquivos.length > 0 && botao("⬇ Baixar tudo deste cliente (ZIP)", (ev) => tentar(() => exportar(c), ev), "largo"),
    ...blocos, zona || "",
    h("section", { class: "pasta" }, h("h2", null, "🕓 Histórico"),
      r.historico.map((x) => h("div", { class: "hist" }, h("div", { class: "suave" }, `${quando(x.em)} · ${x.quem}`), x.acao))),
    ehAdmin() && h("div", { class: "barra" },
      botao("Renomear cliente", () => perguntarTexto("Novo nome", c.nome, async (nome) => {
        await api("renomear_cliente", { id: c.id, nome }); fecharFolha(); await desenhar();
      }), "mini"),
      botao("Excluir cliente", () => confirmar(`Excluir "${c.nome}" e TODOS os arquivos dele? Não dá para desfazer.`, "Excluir", async () => {
        await api("excluir_cliente", { id: c.id }); fecharFolha(); history.back();
      }), "mini perigo")));
}
function blocoDados(c) {
  const fone = (c.telefone || "").replace(/\D/g, "");
  const linhas = [
    ["Telefone", c.telefone && h("span", null, c.telefone, fone.length >= 10 &&
      h("a", { href: `https://wa.me/${fone.length <= 11 ? "55" + fone : fone}`, target: "_blank", rel: "noopener", class: "zap" }, "WhatsApp"))],
    ["Município", c.municipio], ["Banco/agência", c.banco], ["Linha de crédito", c.linha],
    ["Valor do projeto", reais(c.valor)],
    ["Prazo", c.prazo && new Date(c.prazo + "T00:00:00").toLocaleDateString("pt-BR")],
  ].filter(([, v]) => v);
  if (!linhas.length && !ehAdmin()) return null;
  return h("section", { class: "pasta" },
    h("div", { class: "titulo" }, h("h2", null, "📋 Dados do projeto"),
      ehAdmin() && botao("✏️ Editar", () => folhaDados(c), "mini")),
    linhas.length ? h("dl", { class: "dados" }, linhas.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]))
      : h("p", { class: "suave" }, "Nenhum dado preenchido."));
}
function folhaDados(c) {
  const campo = (rotulo, props) => { const el = h("input", { type: "text", ...props }); return [el, h("label", { class: "campo" }, rotulo, el)]; };
  const [tel, lTel] = campo("Telefone", { type: "tel", value: c.telefone, maxLength: 30, placeholder: "(00) 00000-0000" });
  const [mun, lMun] = campo("Município", { value: c.municipio, maxLength: 80 });
  const [ban, lBan] = campo("Banco / agência", { value: c.banco, maxLength: 80, placeholder: "Ex.: BNB - Agência Centro" });
  const [lin, lLin] = campo("Linha de crédito", { value: c.linha, maxLength: 80, placeholder: "Ex.: PRONAF B" });
  const [val, lVal] = campo("Valor do projeto (R$)", { value: c.valor == null ? "" : Number(c.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 }), inputMode: "decimal", placeholder: "85.000,00" });
  const [pra, lPra] = campo("Prazo", { type: "date", value: c.prazo || "" });
  abrirFolha(h("h2", null, `Dados de ${c.nome}`), lTel, lMun, lBan, lLin, lVal, lPra,
    h("p", { class: "suave" }, "Não guarde CPF ou RG aqui: use os arquivos."),
    h("div", { class: "folha-fim" }, botao("Cancelar", fecharFolha), botao("Salvar", (ev) => tentar(async () => {
      await api("dados_cliente", { id: c.id, telefone: tel.value, municipio: mun.value, banco: ban.value,
        linha: lin.value, valor: lerReais(val.value), prazo: pra.value || null });
      fecharFolha(); avisar("Salvo ✔"); await desenhar();
    }, ev), "principal")));
}
function linhaArquivo(a, pasta) {
  const partes = a.caminho.split("/");
  const nome = pasta ? partes.slice(1).join("/") : a.caminho;
  return h("div", { class: "arquivo " + corDoTipo(a.caminho) },
    h("div", { class: "info" }, nome, h("div", { class: "suave" }, `${tamanho(a.tamanho)} · ${quando(a.criado_em)}`)),
    botao("Ver", () => verArquivo(a), "mini"),
    botao("Baixar", (ev) => tentar(() => baixarArquivo(a), ev), "mini"),
    ehAdmin() && botao("🗑", () => confirmar(`Excluir o arquivo "${nome}"?`, "Excluir", async () => {
      await api("excluir_arquivo", { id: a.id }); fecharFolha(); await desenhar();
    }), "mini perigo", { title: "Excluir" }));
}
const extensao = (caminho) => (caminho.split("/").pop().match(/\.([^.]+)$/)?.[1] || "").toLowerCase();
function corDoTipo(caminho) {
  const e = extensao(caminho);
  if (e === "pdf") return "t-pdf";
  if (/^(docx?|docm|word|odt|rtf)$/.test(e)) return "t-word";
  if (/^km[lz]$/.test(e)) return "t-kml";
  if (/^(xls[xmb]?|csv|ods)$/.test(e)) return "t-excel";
  return ""; // .PRONAF_A e os demais ficam brancos
}
async function baixarArquivo(a) {
  const r = await api("url", { id: a.id, baixar: true });
  h("a", { href: r.url, download: a.caminho.split("/").pop() }).click();
}

function verArquivo(a) {
  const e = extensao(a.caminho);
  if (/^(pdf|jpe?g|png|gif|webp|bmp|txt)$/.test(e)) { // o próprio navegador mostra
    const aba = window.open("", "_blank"); // abre já no clique para o navegador não bloquear
    if (aba) aba.opener = null;
    tentar(async () => {
      try {
        const r = await api("url", { id: a.id });
        if (aba) aba.location = r.url; else location.assign(r.url);
      } catch (erro) { aba?.close(); throw erro; }
    });
    return;
  }
  // Os demais nunca baixam sozinhos: abre uma janela dentro do site
  const corpo = h("div", { class: "documento" }, "Abrindo…");
  abrirFolha(h("h2", null, a.caminho.split("/").pop()), corpo,
    h("div", { class: "folha-fim" }, botao("Fechar", fecharFolha),
      botao("⬇ Baixar", (ev) => tentar(() => baixarArquivo(a), ev), "principal")));
  const naoDa = (motivo) => corpo.replaceChildren(h("p", null, motivo), h("p", { class: "suave" }, "Use o botão Baixar para abrir no seu aparelho."));
  if (!/^(docx|docm|doc|word)$/.test(e)) return naoDa("Este formato não pode ser visto no navegador.");
  tentar(async () => {
    try {
      const r = await api("url", { id: a.id });
      const resposta = await fetch(r.url);
      if (!resposta.ok) throw new Error("falha ao buscar");
      const bytes = new Uint8Array(await resposta.arrayBuffer());
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return naoDa("Este é um Word no formato antigo (.doc), que o navegador não mostra. Salvando como .docx no Word, ele passa a abrir aqui.");
      const blocos = await lerDocx(bytes);
      corpo.replaceChildren(h("p", { class: "suave" }, "Visualização simplificada: o layout pode diferir do Word."), ...blocos);
    } catch (erro) {
      if (erro.tipo === "sessao") throw erro;
      console.error(erro);
      naoDa("Não consegui mostrar este documento.");
    }
  });
}

// ============================ leitor de .docx ============================
// Feito no próprio aparelho: o documento não é enviado a nenhum outro serviço.
async function abrirZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fim = bytes.length - 22;
  while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error("arquivo corrompido");
  const itens = new Map();
  let p = v.getUint32(fim + 16, true);
  for (let i = 0; i < v.getUint16(fim + 10, true); i++) {
    const n = v.getUint16(p + 28, true);
    const nome = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + n));
    itens.set(nome, { metodo: v.getUint16(p + 10, true), tam: v.getUint32(p + 20, true), local: v.getUint32(p + 42, true) });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (nome) => {
    const x = itens.get(nome);
    if (!x) return null;
    const ini = x.local + 30 + v.getUint16(x.local + 26, true) + v.getUint16(x.local + 28, true);
    const dados = bytes.subarray(ini, ini + x.tam);
    if (x.metodo === 0) return dados;
    const fluxo = new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(fluxo).arrayBuffer());
  };
}
const filhosXml = (el, nome) => el ? [...el.children].filter((f) => f.localName === nome) : [];
const filhoXml = (el, nome) => filhosXml(el, nome)[0];
const atributo = (el, nome) => el ? [...el.attributes].find((a) => a.localName === nome)?.value : undefined;
const ligado = (el) => !!el && !["0", "false", "none"].includes(atributo(el, "val"));

async function lerDocx(bytes) {
  const ler = await abrirZip(bytes);
  const xml = async (nome) => {
    const b = await ler(nome);
    return b && new DOMParser().parseFromString(new TextDecoder().decode(b), "application/xml");
  };
  const doc = await xml("word/document.xml");
  if (!doc) throw new Error("não é um documento do Word");
  const imagens = new Map();
  const rels = await xml("word/_rels/document.xml.rels");
  for (const r of rels ? rels.getElementsByTagName("Relationship") : []) {
    const alvo = r.getAttribute("Target") || "";
    const tipo = alvo.match(/\.(png|jpe?g|gif|bmp)$/i)?.[1].toLowerCase();
    if (!tipo) continue;
    const dados = await ler(alvo.startsWith("/") ? alvo.slice(1) : "word/" + alvo);
    if (!dados) continue;
    const url = await new Promise((ok) => {
      const f = new FileReader();
      f.onload = () => ok(f.result);
      f.readAsDataURL(new Blob([dados], { type: "image/" + tipo.replace("jpg", "jpeg") }));
    });
    imagens.set(r.getAttribute("Id"), url);
  }

  const trecho = (r) => {
    const f = filhoXml(r, "rPr");
    const span = h("span");
    if (ligado(filhoXml(f, "b"))) span.style.fontWeight = "bold";
    if (ligado(filhoXml(f, "i"))) span.style.fontStyle = "italic";
    if (ligado(filhoXml(f, "u"))) span.style.textDecoration = "underline";
    const sz = Number(atributo(filhoXml(f, "sz"), "val"));
    if (sz) span.style.fontSize = sz / 2 + "pt";
    const cor = atributo(filhoXml(f, "color"), "val");
    if (/^[0-9a-f]{6}$/i.test(cor || "")) span.style.color = "#" + cor;
    const ver = (el) => {
      const n = el.localName;
      if (n === "t") span.append(el.textContent);
      else if (n === "tab") span.append("\t");
      else if (n === "br" || n === "cr") span.append(h("br"));
      else if (n === "blip") { const u = imagens.get(atributo(el, "embed")); if (u) span.append(h("img", { src: u, alt: "imagem" })); }
      else if (n === "imagedata") { const u = imagens.get(atributo(el, "id")); if (u) span.append(h("img", { src: u, alt: "imagem" })); }
      else if (n === "txbxContent") span.append(...blocos(el));
      else if (n === "AlternateContent") { if (el.firstElementChild) ver(el.firstElementChild); }
      else if (n !== "rPr" && n !== "instrText") [...el.children].forEach(ver);
    };
    [...r.children].forEach(ver);
    return span;
  };
  const trechos = (el) => [...el.children].flatMap((f) => {
    if (f.localName === "r") return [trecho(f)];
    if (f.localName === "pPr" || f.localName === "del") return [];
    return trechos(f);
  });
  const paragrafo = (p) => {
    const f = filhoXml(p, "pPr");
    const div = h("div", { class: "par" });
    const alinhar = { center: "center", right: "right", end: "right", both: "justify" }[atributo(filhoXml(f, "jc"), "val")];
    if (alinhar) div.style.textAlign = alinhar;
    if (/^(heading|t[ií]?tulo|title)/i.test(atributo(filhoXml(f, "pStyle"), "val") || "")) div.classList.add("titulo-doc");
    const lista = filhoXml(f, "numPr");
    if (lista) {
      div.style.marginLeft = 16 * (1 + Number(atributo(filhoXml(lista, "ilvl"), "val") || 0)) + "px";
      div.append("• ");
    }
    div.append(...trechos(p));
    return div;
  };
  function blocos(el) {
    return [...el.children].flatMap((f) => {
      if (f.localName === "p") return [paragrafo(f)];
      if (f.localName === "tbl") {
        return [h("table", null, h("tbody", null, filhosXml(f, "tr").map((tr) => h("tr", null, filhosXml(tr, "tc").map((tc) => {
          const td = h("td", null, blocos(tc));
          td.colSpan = Number(atributo(filhoXml(filhoXml(tc, "tcPr"), "gridSpan"), "val")) || 1;
          return td;
        })))))];
      }
      return f.localName === "sdt" || f.localName === "sdtContent" ? blocos(f) : [];
    });
  }
  const corpo = doc.getElementsByTagNameNS("*", "body")[0];
  return blocos(corpo);
}

// ============================ importação ============================
const LIXO = /^(thumbs\.db|desktop\.ini|\.ds_store)$|^~\$|\.tmp$/i;

function escolher(pasta, pronto) {
  const campo = h("input", { type: "file", multiple: true, webkitdirectory: pasta });
  campo.addEventListener("change", () => {
    const itens = [...campo.files].map((f) => ({ file: f, partes: (f.webkitRelativePath || f.name).split("/") }));
    tentar(async () => pronto(itens));
  });
  campo.click();
}
async function lerEntrada(entrada, antes, saida) {
  const partes = [...antes, entrada.name];
  if (entrada.isFile) {
    const file = await new Promise((ok, falha) => entrada.file(ok, falha));
    saida.push({ file, partes });
    return;
  }
  const leitor = entrada.createReader();
  for (;;) {
    const lote = await new Promise((ok, falha) => leitor.readEntries(ok, falha));
    if (!lote.length) break;
    for (const filho of lote) await lerEntrada(filho, partes, saida);
  }
}
function alvoDeSoltar(el, pronto) {
  el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("alvo"); });
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("alvo"); });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    el.classList.remove("alvo");
    // precisa ser lido imediatamente, antes de qualquer espera
    const entradas = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    tentar(async () => {
      const saida = [];
      for (const x of entradas) await lerEntrada(x, [], saida);
      await pronto(saida);
    });
  });
}
// soltar arquivos fora da área não deve abrir o arquivo no navegador
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => e.preventDefault());

const temSubpastaConhecida = (itens) => itens.some((i) => i.partes.length > 2 && categoria(i.partes[1]) !== "outros");

// Dentro da página do cliente: se soltou a pasta do próprio cliente, tira o primeiro nível
function ajustarParaCliente(itens, nome) {
  return itens.map((i) => {
    if (i.partes.length < 2) return i;
    const raiz = i.partes[0];
    const irmaos = itens.filter((x) => x.partes[0] === raiz);
    const ehCliente = categoria(raiz) === "outros" &&
      (semAcento(raiz) === semAcento(nome) || temSubpastaConhecida(irmaos));
    return ehCliente ? { file: i.file, partes: i.partes.slice(1) } : i;
  });
}
// Na importação geral: descobre se cada pasta é de um cliente ou a "Meus Projetos"
function separarPorCliente(itens, cadaPastaUmCliente) {
  const raizes = new Map();
  for (const i of itens) {
    if (i.partes.length < 2) continue;
    if (!raizes.has(i.partes[0])) raizes.set(i.partes[0], []);
    raizes.get(i.partes[0]).push(i);
  }
  const clientes = new Map();
  let soltos = itens.filter((i) => i.partes.length < 2).length;
  const por = (nome, item, partes) => {
    if (!clientes.has(nome)) clientes.set(nome, []);
    clientes.get(nome).push({ file: item.file, partes });
  };
  for (const [raiz, lista] of raizes) {
    const variosClientes = !cadaPastaUmCliente && !temSubpastaConhecida(lista) && lista.some((i) => i.partes.length > 2);
    for (const i of lista) {
      if (!variosClientes) por(raiz, i, i.partes.slice(1));
      else if (i.partes.length > 2) por(i.partes[1], i, i.partes.slice(2));
      else soltos++;
    }
  }
  return { clientes, soltos };
}
function telaImportar() {
  const resumo = h("div");
  let ultimos = [];
  const umCliente = h("input", { type: "checkbox", onchange: () => { if (ultimos.length) receber(ultimos); } });
  const receber = (itens) => {
    ultimos = itens;
    const { clientes, soltos } = separarPorCliente(itens, umCliente.checked);
    if (!clientes.size) { resumo.replaceChildren(h("p", { class: "erro" }, "Nenhuma pasta de cliente encontrada.")); return; }
    const grupos = [...clientes].map(([nome, lista]) => ({ nome, itens: lista }));
    resumo.replaceChildren(
      h("h2", null, `Encontrei ${grupos.length} cliente(s):`),
      h("ul", null, grupos.map((g) => h("li", null, `${g.nome}: ${g.itens.length} arquivo(s)`))),
      soltos ? h("p", { class: "suave" }, `${soltos} arquivo(s) fora de pastas de cliente serão ignorados.`) : "",
      botao("✅ Confirmar importação", (ev) => tentar(() => importar(grupos), ev), "principal largo"));
  };
  const zona = h("div", { class: "soltar" },
    h("p", null, h("strong", null, "Arraste aqui a pasta “Meus Projetos” ou pastas de clientes")),
    botao("📂 Escolher pasta", () => escolher(true, receber)));
  alvoDeSoltar(zona, receber);
  $tela.replaceChildren(h("header", { class: "topo" }, voltar(), h("h1", null, "Importar pastas")),
    zona,
    h("label", { class: "marcar" }, umCliente, "Cada pasta escolhida é um único cliente"),
    h("p", { class: "suave" }, "Arquivos que já estão no site e não mudaram são pulados. Pode importar de novo sem duplicar. Limite: 50 MB por arquivo."),
    resumo);
}

function telaProgresso(titulo) {
  const barra = h("progress", { max: 1, value: 0 });
  const detalhe = h("p", { class: "suave" });
  abrirFolha(h("h2", null, titulo), barra, detalhe, h("p", null, "Não feche esta página."));
  E.ocupado = true;
  return (feito, total, texto) => { barra.value = total ? feito / total : 1; detalhe.textContent = `${feito} de ${total} · ${texto}`; };
}

async function importar(grupos) {
  if (E.ocupado) return;
  const fila = grupos.map((g) => ({ ...g, itens: g.itens.filter((i) => !LIXO.test(i.file.name)) })).filter((g) => g.itens.length);
  const total = fila.reduce((n, g) => n + g.itens.length, 0);
  if (!total) return avisar("Nenhum arquivo para enviar.", true);
  const bytes = fila.reduce((n, g) => n + g.itens.reduce((m, i) => m + i.file.size, 0), 0);
  if (E.espaco + bytes > ESPACO) avisar("Atenção: o espaço de 1 GB pode acabar durante o envio.", true);
  const progresso = telaProgresso("Enviando arquivos");
  const erros = [];
  let feito = 0, enviados = 0, pulados = 0;
  try {
    for (const g of fila) {
      let cliente = g.cliente;
      try { cliente ||= (await api("criar_cliente", { nome: g.nome })).cliente; }
      catch (e) { erros.push(`${g.nome}: ${e.message}`); feito += g.itens.length; continue; }
      let novos = 0, proximo = 0;
      const enviarUm = async (i) => {
        const caminho = i.partes.join("/");
        progresso(feito, total, `${cliente.nome} / ${caminho}`);
        try {
          if (i.file.size > LIMITE) throw new Error("maior que 50 MB");
          const dados = { cliente_id: cliente.id, caminho, tamanho: i.file.size, modificado: i.file.lastModified, mime: i.file.type };
          const r = await api("upload_iniciar", dados);
          if (r.pular) pulados++;
          else {
            const envio = await fetch(r.url, { method: "PUT", headers: { "content-type": i.file.type || "application/octet-stream" }, body: i.file });
            if (!envio.ok) throw new Error("falha no envio (espaço cheio ou internet)");
            await api("upload_concluir", { ...dados, chave: r.chave });
            novos++; enviados++;
          }
        } catch (e) {
          if (e.tipo === "sessao") throw e;
          erros.push(`${cliente.nome} / ${caminho}: ${e.message}`);
        }
        feito++;
      };
      // 3 envios em paralelo: bem mais rápido em internet lenta, sem sobrecarregar
      await Promise.all(Array.from({ length: Math.min(3, g.itens.length) }, async () => {
        while (proximo < g.itens.length) await enviarUm(g.itens[proximo++]);
      }));
      if (novos) await api("registrar_importacao", { cliente_id: cliente.id, quantidade: novos });
    }
  } finally {
    E.ocupado = false;
    fecharFolha();
  }
  abrirFolha(h("h2", null, "Importação terminada"),
    h("p", null, `${enviados} enviado(s), ${pulados} já estavam no site, ${erros.length} com erro.`),
    erros.length > 0 && h("p", { class: "suave" }, "Importe de novo para tentar só os que falharam."),
    erros.length > 0 && h("ul", null, erros.slice(0, 50).map((e) => h("li", null, e))),
    h("div", { class: "folha-fim" }, botao("OK", () => {
      fecharFolha();
      if (E.pagina.v === "importar") history.back(); else desenhar();
    }, "principal")));
}

// ============================ exportação (ZIP) ============================
const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABELA_CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function campos(...lista) { // pares [valor, nº de bytes] em little-endian
  const out = [];
  for (const [v, n] of lista) for (let i = 0; i < n; i++) out.push(Math.floor(v / 256 ** i) & 255);
  return new Uint8Array(out);
}
// ZIP sem compressão (PDFs e fotos já são comprimidos)
async function criarZip(entradas) {
  const partes = [], indice = [];
  let posicao = 0, tamIndice = 0;
  for (const { nome, blob, data } of entradas) {
    const n = new TextEncoder().encode(nome);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const d = new Date(data || Date.now());
    const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dia = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const comum = [[20, 2], [0x0800, 2], [0, 2], [hora, 2], [dia, 2], [crc, 4], [blob.size, 4], [blob.size, 4], [n.length, 2], [0, 2]];
    const local = campos([0x04034b50, 4], ...comum);
    const central = campos([0x02014b50, 4], [20, 2], ...comum, [0, 2], [0, 2], [0, 2], [0, 4], [posicao, 4]);
    partes.push(local, n, blob);
    indice.push(central, n);
    posicao += local.length + n.length + blob.size;
    tamIndice += central.length + n.length;
  }
  const fim = campos([0x06054b50, 4], [0, 2], [0, 2], [entradas.length, 2], [entradas.length, 2], [tamIndice, 4], [posicao, 4], [0, 2]);
  return new Blob([...partes, ...indice, fim], { type: "application/zip" });
}
const nomeWindows = (s) => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "_";

function planilha(clientes) {
  const cel = (v) => { v = String(v ?? ""); if (/^[=+\-@]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
  const linhas = [["Cliente", "Status", "Observação", "Telefone", "Município", "Banco/agência", "Linha de crédito", "Valor (R$)", "Prazo", "Atualizado em"],
    ...clientes.map((c) => [c.nome, STATUS[c.status][1], c.obs, c.telefone, c.municipio, c.banco, c.linha,
      c.valor == null ? "" : Number(c.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 }),
      c.prazo ? new Date(c.prazo + "T00:00:00").toLocaleDateString("pt-BR") : "", quando(c.atualizado_em)])];
  return new Blob(["\uFEFF" + linhas.map((l) => l.map(cel).join(";")).join("\r\n")], { type: "text/csv" });
}

async function exportar(cliente) {
  if (E.ocupado) return;
  const r = await api("exportar", cliente ? { cliente_id: cliente.id } : {});
  const progresso = telaProgresso("Preparando o ZIP");
  try {
    const entradas = [];
    const raiz = cliente ? "" : "Meus Projetos/";
    let feito = 0;
    for (const a of r.arquivos) {
      progresso(feito++, r.arquivos.length, a.caminho);
      const resp = await fetch(a.url);
      if (!resp.ok) throw new Error("Não consegui baixar: " + a.caminho);
      entradas.push({ nome: raiz + [a.cliente, ...a.caminho.split("/")].map(nomeWindows).join("/"), blob: await resp.blob(), data: a.modificado });
    }
    if (!cliente) entradas.push({ nome: raiz + "lista-de-clientes.csv", blob: planilha(r.clientes) });
    const url = URL.createObjectURL(await criarZip(entradas));
    const hoje = new Date().toLocaleDateString("sv-SE");
    h("a", { href: url, download: `${nomeWindows(cliente ? cliente.nome : "CONSULTEC")} ${hoje}.zip` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (!cliente && ehAdmin()) await api("backup_feito");
  } finally {
    E.ocupado = false;
    fecharFolha();
  }
}

// ============================ links de acesso ============================
async function telaLinks() {
  await carregarLista();
  const { links } = await api("links");
  $tela.replaceChildren(
    h("header", { class: "topo" }, voltar(), h("h1", null, "Links de acesso")),
    botao("➕ Novo link", () => folhaLink(), "principal largo"),
    ...links.map((l) => {
      const eu = l.id === E.eu.id;
      const bloqueado = l.ativo && l.bloqueado_ate && new Date(l.bloqueado_ate) > new Date();
      const alcance = l.papel === "admin" || l.todos ? "todos os clientes" : `${l.clientes.length} cliente(s)`;
      return h("article", { class: "cartao " + (l.ativo ? "s-contratado" : "s-a_fazer") },
        h("strong", null, l.nome + (eu ? " (você)" : "")),
        h("div", null, `${PAPEIS[l.papel]} · ${alcance}`),
        h("div", { class: "suave" }, `${l.ativo ? "Ativo" : "DESATIVADO"} · último acesso: ${quando(l.ultimo_acesso)}`),
        bloqueado && h("p", { class: "alerta" }, `🔒 Bloqueado por PIN errado até ${quando(l.bloqueado_ate)}.`),
        !eu && h("div", { class: "barra" },
          bloqueado && botao("Desbloquear", (ev) => tentar(async () => {
            await api("editar_link", { id: l.id, ativo: true }); avisar("Desbloqueado ✔"); await desenhar();
          }, ev), "mini"),
          botao(l.ativo ? "Desativar" : "Ativar", (ev) => tentar(async () => {
            await api("editar_link", { id: l.id, ativo: !l.ativo }); await desenhar();
          }, ev), "mini"),
          l.papel !== "admin" && botao("Clientes", () => folhaLink(l), "mini"),
          botao("Novo link/PIN", () => confirmar(`Gerar novo link e PIN para ${l.nome}? O atual deixa de funcionar.`, "Gerar", async () => {
            const r = await api("renovar_link", { id: l.id }); await desenhar(); mostrarLink(l.nome, r);
          }), "mini"),
          botao("Desconectar aparelhos", () => confirmar(`Desconectar todos os aparelhos de ${l.nome}? O link e o PIN continuam os mesmos; será preciso digitar o PIN de novo.`, "Desconectar", async () => {
            await api("desconectar_link", { id: l.id }); fecharFolha(); avisar("Aparelhos desconectados ✔");
          }), "mini"),
          botao("Excluir", () => confirmar(`Excluir o link de ${l.nome}?`, "Excluir", async () => {
            await api("excluir_link", { id: l.id }); fecharFolha(); await desenhar();
          }), "mini perigo")));
    }));
}
function folhaLink(existente) {
  const nome = h("input", { type: "text", maxLength: 60, placeholder: "Nome da pessoa (ex.: Gerente BNB)" });
  const papel = h("select", null, Object.entries(PAPEIS).map(([v, t]) => h("option", { value: v }, t)));
  papel.value = "gerente";
  const todos = h("input", { type: "checkbox", checked: existente ? existente.todos : true });
  const escolhas = [...E.clientes].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((c) => ({
    id: c.id, caixa: h("input", { type: "checkbox", checked: !!existente?.clientes.includes(c.id) }), nome: c.nome }));
  const quais = h("div", { hidden: todos.checked }, escolhas.map((e) => h("label", { class: "marcar" }, e.caixa, e.nome)));
  todos.addEventListener("change", () => { quais.hidden = todos.checked; });
  const salvar = (ev) => tentar(async () => {
    const perm = { todos: todos.checked, clientes: escolhas.filter((e) => e.caixa.checked).map((e) => e.id) };
    if (existente) {
      await api("editar_link", { id: existente.id, ...perm }); fecharFolha(); await desenhar();
    } else {
      const r = await api("criar_link", { nome: nome.value, papel: papel.value, ...perm });
      await desenhar();
      mostrarLink(nome.value, r);
    }
  }, ev);
  abrirFolha(h("h2", null, existente ? `Clientes de ${existente.nome}` : "Novo link"),
    !existente && h("p", null, nome), !existente && h("p", null, papel),
    h("label", { class: "marcar" }, todos, "Vê todos os clientes"), quais,
    h("div", { class: "folha-fim" }, botao("Cancelar", fecharFolha), botao("Salvar", salvar, "principal")));
}
function mostrarLink(nome, r) {
  const url = `${location.origin}${location.pathname}#k=${r.token}`;
  const copiar = (t) => tentar(async () => { await navigator.clipboard.writeText(t); avisar("Copiado ✔"); });
  abrirFolha(h("h2", null, `Acesso de ${nome}`),
    h("p", null, h("strong", null, "Copie agora: "), "por segurança, o link e o PIN não aparecem de novo."),
    h("p", { class: "copiavel" }, url), botao("Copiar link", () => copiar(url), "largo"),
    h("p", { class: "copiavel" }, "PIN: " + r.pin), botao("Copiar PIN", () => copiar(r.pin), "largo"),
    h("p", { class: "suave" }, "Mais seguro: envie o link por mensagem e diga o PIN por telefone."),
    h("div", { class: "folha-fim" }, botao("Pronto", fecharFolha, "principal")));
}

// ============================ avisos (Telegram) ============================
async function telaAvisos() {
  const s = await api("telegram_status");
  const token = h("input", { type: "password", autocomplete: "off", placeholder: "Cole aqui o código do BotFather" });
  $tela.replaceChildren(
    h("header", { class: "topo" }, voltar(), h("h1", null, "Avisos no Telegram")),
    h("div", { class: "cartao " + (s.conectado ? "s-contratado" : "s-andamento") },
      s.conectado ? `✅ Conectado ao Telegram de ${s.nome}` : "Ainda não conectado.",
      s.conectado && h("div", { class: "barra" }, botao("Enviar teste", (ev) => tentar(async () => {
        await api("telegram_testar"); avisar("Teste enviado ✔");
      }, ev), "mini"))),
    h("ol", null,
      h("li", null, "No Telegram, procure @BotFather (com selo azul), envie /newbot e siga as perguntas."),
      h("li", null, "Ele mostra um código longo (token). Copie."),
      h("li", null, "Toque no link do seu novo bot, aperte Começar e envie “oi”."),
      h("li", null, "Cole o código abaixo e clique em Conectar.")),
    token, h("p", null, botao("Conectar", (ev) => tentar(async () => {
      const r = await api("telegram_conectar", { token: token.value.trim() });
      avisar(`Conectado a ${r.nome} ✔`); await desenhar();
    }, ev), "principal largo")));
}

// ============================ início ============================
if (window.top !== window.self) { // proteção contra clickjacking
  $tela.replaceChildren(h("p", { class: "centro" }, "Abra este sistema diretamente pelo seu link."));
} else if (!window.CONFIG?.API_URL || window.CONFIG.API_URL.startsWith("COLE")) {
  $tela.replaceChildren(h("p", { class: "centro" }, "Falta configurar: edite o arquivo config.js com o endereço da função."));
} else if (!sessao) {
  telaPin();
} else {
  abrir().catch((e) => {
    if (e.tipo === "sessao") return;
    $tela.replaceChildren(h("div", { class: "centro" }, h("p", null, e.message), botao("Tentar de novo", () => location.reload(), "principal")));
  });
}
