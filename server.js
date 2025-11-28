// server.js
// Backend Óia o Rango • Cobranças + Agendamentos via WhatsApp Web + SQLite

const express = require("express");
const cors = require("cors");
const path = require("path");
const nodeCron = require("node-cron");
const db = require("./db");

// WhatsApp Web
const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");

// ======================
// CONFIGURAÇÃO WHATSAPP
// ======================

let whatsappReady = false;

const client = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"]
  }
});

client.on("qr", (qr) => {
  console.log("📱 QR CODE GERADO, ESCANEIE NO WHATSAPP:");
  qrcode.generate(qr, { small: true });
});

client.on("ready", () => {
  whatsappReady = true;
  console.log("✅ WhatsApp conectado e pronto para uso!");
});

client.on("auth_failure", (msg) => {
  console.error("❌ Falha na autenticação:", msg);
});

client.initialize();

// ======================
// APP EXPRESS
// ======================

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

// arquivos estáticos (frontend em /public)
app.use(express.static(path.join(__dirname, "public")));

// ======================
// HELPERS GERAIS
// ======================

// Formatar número de telefone para chatId do WhatsApp
function formatNumber(number) {
  const digits = String(number).replace(/\D/g, "");
  const withCountry = digits.startsWith("55") ? digits : `55${digits}`;
  return withCountry + "@c.us";
}

// Data para 'YYYY-MM-DD'
function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Próxima data de cobrança baseada na recorrência
function calcularProximaData(dataStr, recorrencia) {
  const d = new Date(dataStr + "T00:00:00");
  if (recorrencia === "mensal") {
    d.setMonth(d.getMonth() + 1);
  } else if (recorrencia === "semanal") {
    d.setDate(d.getDate() + 7);
  } else if (recorrencia === "anual") {
    d.setFullYear(d.getFullYear() + 1);
  } else {
    d.setMonth(d.getMonth() + 1);
  }
  return formatDate(d);
}

// Substituir variáveis no template de mensagem
function renderTemplate(template, data) {
  return template
    .replace(/\{nome\}/g, data.nome || "")
    .replace(/\{valor\}/g, data.valor || "")
    .replace(/\{vencimento\}/g, data.vencimento || "")
    .replace(/\{plano\}/g, data.plano || "")
    .replace(/\{hoje\}/g, data.hoje || "");
}

// ======================
// STATUS / SAÚDE
// ======================

app.get("/status", (req, res) => {
  res.json({
    api: "ok",
    whatsappReady
  });
});

// ======================
// ROTAS WHATSAPP
// ======================

// Enviar texto manualmente (para testes ou uso externo)
app.post("/send-text", async (req, res) => {
  try {
    const { number, message } = req.body;
    if (!number || !message) {
      return res
        .status(400)
        .json({ error: "Campos 'number' e 'message' são obrigatórios." });
    }

    if (!whatsappReady) {
      return res.status(503).json({
        error: "WhatsApp ainda não está pronto. Escaneie o QR Code no terminal."
      });
    }

    const chatId = formatNumber(number);
    await client.sendMessage(chatId, message);

    res.json({ success: true, chatId });
  } catch (err) {
    console.error("Erro ao enviar mensagem:", err);
    res.status(500).json({ error: "Erro interno ao enviar mensagem." });
  }
});

// ======================
// ROTAS: CLIENTES
// ======================

app.get("/api/clientes", (req, res) => {
  try {
    const rows = db
      .prepare("SELECT * FROM clientes ORDER BY id DESC")
      .all();
    res.json(rows);
  } catch (err) {
    console.error("Erro ao listar clientes:", err);
    res.status(500).json({ error: "Erro ao listar clientes" });
  }
});

app.post("/api/clientes", (req, res) => {
  try {
    const { nome, whatsapp, email } = req.body;
    if (!nome || !whatsapp) {
      return res
        .status(400)
        .json({ error: "Campos 'nome' e 'whatsapp' são obrigatórios." });
    }

    const stmt = db.prepare(
      "INSERT INTO clientes (nome, whatsapp, email, status) VALUES (?, ?, ?, 'ativo')"
    );
    const result = stmt.run(nome, whatsapp, email || null);

    res.json({
      id: result.lastInsertRowid,
      nome,
      whatsapp,
      email: email || null,
      status: "ativo"
    });
  } catch (err) {
    console.error("Erro ao criar cliente:", err);
    res.status(500).json({ error: "Erro ao criar cliente" });
  }
});

app.put("/api/clientes/:id", (req, res) => {
  try {
    const { id } = req.params;
    const { nome, whatsapp, email, status } = req.body;

    const stmt = db.prepare(
      "UPDATE clientes SET nome = ?, whatsapp = ?, email = ?, status = ? WHERE id = ?"
    );
    stmt.run(
      nome,
      whatsapp,
      email || null,
      status || "ativo",
      id
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Erro ao atualizar cliente:", err);
    res.status(500).json({ error: "Erro ao atualizar cliente" });
  }
});

// ======================
// ROTAS: PRODUTOS
// ======================

app.get("/api/produtos", (req, res) => {
  try {
    const rows = db.prepare("SELECT * FROM produtos ORDER BY nome").all();
    res.json(rows);
  } catch (err) {
    console.error("Erro ao listar produtos:", err);
    res.status(500).json({ error: "Erro ao listar produtos" });
  }
});

app.post("/api/produtos", (req, res) => {
  try {
    const { nome, valor } = req.body;
    if (!nome || valor == null) {
      return res
        .status(400)
        .json({ error: "Campos 'nome' e 'valor' são obrigatórios." });
    }

    const stmt = db.prepare(
      "INSERT INTO produtos (nome, valor) VALUES (?, ?)"
    );
    const result = stmt.run(nome, valor);

    res.json({
      id: result.lastInsertRowid,
      nome,
      valor
    });
  } catch (err) {
    console.error("Erro ao criar produto:", err);
    res.status(500).json({ error: "Erro ao criar produto" });
  }
});

// ======================
// ROTAS: MENSAGEM PADRÃO
// ======================

// Usando apenas 1 mensagem padrão (a mais recente)
app.get("/api/mensagem", (req, res) => {
  try {
    const row = db
      .prepare("SELECT * FROM mensagens ORDER BY id DESC LIMIT 1")
      .get();
    res.json(row || null);
  } catch (err) {
    console.error("Erro ao buscar mensagem:", err);
    res.status(500).json({ error: "Erro ao buscar mensagem" });
  }
});

app.post("/api/mensagem", (req, res) => {
  try {
    const { descricao, texto } = req.body;
    if (!descricao || !texto) {
      return res
        .status(400)
        .json({ error: "Campos 'descricao' e 'texto' são obrigatórios." });
    }

    // remove todas e insere uma única, pra simplificar
    db.prepare("DELETE FROM mensagens").run();
    const stmt = db.prepare(
      "INSERT INTO mensagens (descricao, texto) VALUES (?, ?)"
    );
    const result = stmt.run(descricao, texto);

    res.json({ id: result.lastInsertRowid, descricao, texto });
  } catch (err) {
    console.error("Erro ao salvar mensagem:", err);
    res.status(500).json({ error: "Erro ao salvar mensagem" });
  }
});

// ======================
// ROTAS: ASSINATURAS
// ======================

// Lista todas as assinaturas + dados do cliente
app.get("/api/assinaturas", (req, res) => {
  try {
    const rows = db
      .prepare(
        `
        SELECT a.*, c.nome AS cliente_nome, c.whatsapp
        FROM assinaturas a
        JOIN clientes c ON c.id = a.cliente_id
        ORDER BY a.data_proxima_cobranca ASC
      `
      )
      .all();
    res.json(rows);
  } catch (err) {
    console.error("Erro ao listar assinaturas:", err);
    res.status(500).json({ error: "Erro ao listar assinaturas" });
  }
});

// Cria uma assinatura (com opção de produtos)
app.post("/api/assinaturas", (req, res) => {
  try {
    const {
      cliente_id,
      nome_plano,
      valor_total,
      data_proxima_cobranca,
      recorrencia,
      produtos_ids
    } = req.body;

    if (
      !cliente_id ||
      !nome_plano ||
      valor_total == null ||
      !data_proxima_cobranca ||
      !recorrencia
    ) {
      return res.status(400).json({
        error:
          "Campos 'cliente_id', 'nome_plano', 'valor_total', 'data_proxima_cobranca' e 'recorrencia' são obrigatórios."
      });
    }

    const insertAss = db.prepare(
      `
      INSERT INTO assinaturas
      (cliente_id, nome_plano, valor_total, data_proxima_cobranca, recorrencia, status)
      VALUES (?, ?, ?, ?, ?, 'ativa')
    `
    );

    const result = insertAss.run(
      cliente_id,
      nome_plano,
      valor_total,
      data_proxima_cobranca,
      recorrencia
    );
    const assinaturaId = result.lastInsertRowid;

    if (Array.isArray(produtos_ids) && produtos_ids.length > 0) {
      const insertAP = db.prepare(
        "INSERT INTO assinatura_produtos (assinatura_id, produto_id) VALUES (?, ?)"
      );
      const insertMany = db.transaction((ids) => {
        ids.forEach((pid) => insertAP.run(assinaturaId, pid));
      });
      insertMany(produtos_ids);
    }

    res.json({
      id: assinaturaId,
      cliente_id,
      nome_plano,
      valor_total,
      data_proxima_cobranca,
      recorrencia
    });
  } catch (err) {
    console.error("Erro ao criar assinatura:", err);
    res.status(500).json({ error: "Erro ao criar assinatura" });
  }
});

// Atualiza assinatura (sem mexer nos produtos pra simplificar)
app.put("/api/assinaturas/:id", (req, res) => {
  try {
    const { id } = req.params;
    const {
      nome_plano,
      valor_total,
      data_proxima_cobranca,
      recorrencia,
      status
    } = req.body;

    const stmt = db.prepare(
      `
      UPDATE assinaturas
      SET nome_plano = ?, valor_total = ?, data_proxima_cobranca = ?, recorrencia = ?, status = ?
      WHERE id = ?
    `
    );

    stmt.run(
      nome_plano,
      valor_total,
      data_proxima_cobranca,
      recorrencia,
      status || "ativa",
      id
    );

    res.json({ success: true });
  } catch (err) {
    console.error("Erro ao atualizar assinatura:", err);
    res.status(500).json({ error: "Erro ao atualizar assinatura" });
  }
});

// ======================
// ROTAS: AGENDAMENTOS
// ======================

// Criar agendamento
app.post("/api/agendamentos", (req, res) => {
  try {
    const {
      cliente_id,
      assinatura_id,
      mensagem,
      tipo,        // 'unico','diario','semanal','mensal'
      dia_semana,  // 0-6 (semanal)
      dia_mes,     // 1-31 (mensal)
      data_unica,  // 'YYYY-MM-DD'
      horario      // 'HH:MM'
    } = req.body;

    if (!cliente_id || !mensagem || !tipo || !horario) {
      return res.status(400).json({
        error:
          "Campos 'cliente_id', 'mensagem', 'tipo' e 'horario' são obrigatórios."
      });
    }

    const stmt = db.prepare(`
      INSERT INTO agendamentos
      (cliente_id, assinatura_id, mensagem, tipo, dia_semana, dia_mes, data_unica, horario, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const result = stmt.run(
      cliente_id,
      assinatura_id || null,
      mensagem,
      tipo,
      dia_semana != null ? dia_semana : null,
      dia_mes != null ? dia_mes : null,
      data_unica || null,
      horario
    );

    res.json({ success: true, id: result.lastInsertRowid });
  } catch (err) {
    console.error("Erro ao criar agendamento:", err);
    res.status(500).json({ error: "Erro ao criar agendamento" });
  }
});

// Listar agendamentos ativos
app.get("/api/agendamentos", (req, res) => {
  try {
    const rows = db
      .prepare(
        `
        SELECT a.*, c.nome AS cliente_nome, c.whatsapp
        FROM agendamentos a
        JOIN clientes c ON c.id = a.cliente_id
        WHERE a.ativo = 1
        ORDER BY a.id DESC
      `
      )
      .all();
    res.json(rows);
  } catch (err) {
    console.error("Erro ao listar agendamentos:", err);
    res.status(500).json({ error: "Erro ao listar agendamentos" });
  }
});

// Desativar agendamento
app.put("/api/agendamentos/:id/desativar", (req, res) => {
  try {
    const { id } = req.params;
    db.prepare("UPDATE agendamentos SET ativo = 0 WHERE id = ?").run(id);
    res.json({ success: true });
  } catch (err) {
    console.error("Erro ao desativar agendamento:", err);
    res.status(500).json({ error: "Erro ao desativar agendamento" });
  }
});

// ======================
// ROTAS: HISTÓRICO DE ENVIOS
// ======================

app.get("/api/envios", (req, res) => {
  try {
    const rows = db
      .prepare(
        `
        SELECT e.*, c.nome AS cliente_nome, a.nome_plano
        FROM envios e
        JOIN clientes c ON c.id = e.cliente_id
        JOIN assinaturas a ON a.id = e.assinatura_id
        ORDER BY e.data_envio DESC
      `
      )
      .all();
    res.json(rows);
  } catch (err) {
    console.error("Erro ao listar envios:", err);
    res.status(500).json({ error: "Erro ao listar envios" });
  }
});

// ======================
// PROCESSO: COBRANÇAS DIÁRIAS
// ======================

async function processarCobrancasDiarias() {
  if (!whatsappReady) {
    console.log("⚠️ WhatsApp não está pronto. Pulando cobranças de hoje.");
    return;
  }

  const hoje = formatDate(new Date());
  console.log("▶️ Rodando cobrança automática para data:", hoje);

  const msgRow = db
    .prepare("SELECT texto FROM mensagens ORDER BY id DESC LIMIT 1")
    .get();
  const modelo =
    msgRow?.texto ||
    "Olá {nome}, sua assinatura {plano} vence hoje no valor de R$ {valor}, vencimento {vencimento}.";

  const assinaturas = db
    .prepare(
      `
      SELECT a.*, c.nome AS cliente_nome, c.whatsapp
      FROM assinaturas a
      JOIN clientes c ON c.id = a.cliente_id
      WHERE a.status = 'ativa' AND a.data_proxima_cobranca = ?
    `
    )
    .all(hoje);

  if (!assinaturas.length) {
    console.log("ℹ️ Nenhuma assinatura para cobrar hoje.");
    return;
  }

  const insertEnvio = db.prepare(
    `
    INSERT INTO envios
    (cliente_id, assinatura_id, data_envio, mensagem_enviada, status, erro)
    VALUES (?, ?, datetime('now'), ?, ?, ?)
  `
  );

  const updateData = db.prepare(
    "UPDATE assinaturas SET data_proxima_cobranca = ? WHERE id = ?"
  );

  for (const a of assinaturas) {
    const mensagem = renderTemplate(modelo, {
      nome: a.cliente_nome,
      valor: a.valor_total.toFixed(2).replace(".", ","),
      vencimento: a.data_proxima_cobranca.split("-").reverse().join("/"),
      plano: a.nome_plano
    });

    try {
      const chatId = formatNumber(a.whatsapp);
      await client.sendMessage(chatId, mensagem);

      insertEnvio.run(a.cliente_id, a.id, mensagem, "sucesso", null);

      const proximaData = calcularProximaData(
        a.data_proxima_cobranca,
        a.recorrencia
      );
      updateData.run(proximaData, a.id);

      console.log(
        `✅ Cobrança enviada para ${a.cliente_nome} (${a.whatsapp})`
      );
    } catch (err) {
      console.error(
        `❌ Erro ao enviar cobrança para ${a.cliente_nome}:`,
        err.message
      );
      insertEnvio.run(a.cliente_id, a.id, mensagem, "erro", err.message);
    }
  }
}

// Endpoint para rodar cobranças na mão (teste)
app.post("/api/cobrancas/run", async (req, res) => {
  processarCobrancasDiarias();
  res.json({ ok: true, message: "Processo de cobrança iniciado." });
});

// CRON: roda todo dia às 09:00
nodeCron.schedule("0 9 * * *", () => {
  processarCobrancasDiarias();
});

// ======================
// PROCESSO: AGENDAMENTOS
// ======================

async function executarAgendamentos() {
  if (!whatsappReady) return;

  const agora = new Date();
  const horaAtual = `${String(agora.getHours()).padStart(2, "0")}:${String(
    agora.getMinutes()
  ).padStart(2, "0")}`;
  const diaSemana = agora.getDay(); // 0-6
  const diaMes = agora.getDate();
  const dataHoje = agora.toISOString().split("T")[0];

  const agendamentos = db
    .prepare(
      `
      SELECT a.*, c.nome AS cliente_nome, c.whatsapp
      FROM agendamentos a
      JOIN clientes c ON c.id = a.cliente_id
      WHERE a.ativo = 1
    `
    )
    .all();

  for (const ag of agendamentos) {
    if (ag.horario !== horaAtual) continue;

    let deveEnviar = false;

    if (ag.tipo === "unico" && ag.data_unica === dataHoje) deveEnviar = true;
    if (ag.tipo === "diario") deveEnviar = true;
    if (ag.tipo === "semanal" && Number(ag.dia_semana) === diaSemana)
      deveEnviar = true;
    if (ag.tipo === "mensal" && Number(ag.dia_mes) === diaMes)
      deveEnviar = true;

    if (!deveEnviar) continue;

    try {
      const chatId = formatNumber(ag.whatsapp);

      const msgFinal = renderTemplate(ag.mensagem, {
        nome: ag.cliente_nome,
        hoje: dataHoje.split("-").reverse().join("/")
      });

      await client.sendMessage(chatId, msgFinal);

      console.log(`📨 Agendamento enviado para ${ag.cliente_nome}`);

      if (ag.tipo === "unico") {
        db.prepare("UPDATE agendamentos SET ativo = 0 WHERE id = ?").run(
          ag.id
        );
      }
    } catch (err) {
      console.error(
        `Erro ao enviar agendamento para ${ag.cliente_nome}:`,
        err.message
      );
    }
  }
}

// CRON: executa agendamentos a cada minuto
nodeCron.schedule("* * * * *", () => {
  executarAgendamentos();
});

// ======================
// START SERVIDOR
// ======================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("🚀 Servidor rodando em http://localhost:" + PORT);
});
