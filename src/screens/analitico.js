/*=================================================
  ANALITICO – com Chart.js, tooltips formatados,
  alternância Valor/Litros, gráfico de evolução de preços,
  cache e filtro global por empresa
=================================================*/

// Instâncias globais dos gráficos
let chartMensal, chartMotoristas, chartVeiculos, chartCombustivel, chartPizzaComb, chartPizzaMotor, chartEvolucaoPrecos, chartDescarga;

// Cache dos dados calculados
let _dadosAnaliticoAtual = null;

/**
 * Baixa como PNG o gráfico Chart.js da aba do Analítico indicada por `nomeGrafico`.
 * OBS: esta função nunca existia: os botões "Baixar PNG" já presentes no HTML
 * (ex: Evolução de Preços) chamavam uma função inexistente e não funcionavam.
 */
function baixarGrafico(nomeGrafico) {
    const charts = {
        mensal: () => chartMensal,
        motoristas: () => chartMotoristas,
        veiculos: () => chartVeiculos,
        combustivel: () => chartCombustivel,
        pizzaCombustivel: () => chartPizzaComb,
        pizzaMotorista: () => chartPizzaMotor,
        evolucaoPrecos: () => chartEvolucaoPrecos,
        descarga: () => chartDescarga,
    };
    const chart = charts[nomeGrafico]?.();
    if (!chart) { mostrarToast('Gráfico ainda não carregado.', 'aviso'); return; }
    // Fundo pintado com a cor do cartão: o PNG saía transparente e, no tema
    // escuro, os rótulos claros sumiam ao abrir a imagem num fundo branco.
    const origem = chart.canvas;
    const tela = document.createElement('canvas');
    tela.width = origem.width; tela.height = origem.height;
    const ctx = tela.getContext('2d');
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#ffffff';
    ctx.fillRect(0, 0, tela.width, tela.height);
    ctx.drawImage(origem, 0, 0);
    const link = document.createElement('a');
    link.href = tela.toDataURL('image/png');
    link.download = `${nomeGrafico}-${_hojeISO()}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
}

// Métrica atual: 'gasto' ou 'litros' (padrão 'gasto')
let metricaAtual = 'gasto';

// ========== INICIALIZAÇÃO DOS BOTÕES DE MÉTRICA ==========
function inicializarBotoesMetrica() {
    const btnGasto = document.getElementById('btnMetricaGasto');
    const btnLitros = document.getElementById('btnMetricaLitros');
    if (!btnGasto || !btnLitros) return;

    btnGasto.addEventListener('click', () => setMetrica('gasto'));
    btnLitros.addEventListener('click', () => setMetrica('litros'));

    // Define o estado inicial
    atualizarBotoesMetrica();
}

function atualizarBotoesMetrica() {
    const btnGasto = document.getElementById('btnMetricaGasto');
    const btnLitros = document.getElementById('btnMetricaLitros');
    if (!btnGasto || !btnLitros) return;

    // Classe, não estilo inline: o tema e o hover continuam valendo.
    btnGasto.classList.toggle('ativo', metricaAtual === 'gasto');
    btnLitros.classList.toggle('ativo', metricaAtual !== 'gasto');
    btnGasto.setAttribute('aria-pressed', String(metricaAtual === 'gasto'));
    btnLitros.setAttribute('aria-pressed', String(metricaAtual !== 'gasto'));
}

function setMetrica(metrica) {
    if (metrica !== 'gasto' && metrica !== 'litros') return;
    metricaAtual = metrica;
    atualizarBotoesMetrica();

    // Recarrega a aba atual com a nova métrica
    if (_dadosAnaliticoAtual) {
        const botaoAtivo = document.querySelector("#analiticoAbas .aba-btn.ativa");
        const abaId = botaoAtivo?.dataset.aba || 'mensal';
        trocarAba(abaId, botaoAtivo);
    }
}

// ========== FUNÇÕES ORIGINAIS (com filtro global) ==========
function preencherSelectsAnalitico() {
    preencherSelect("analiticoCombustivel",
        db.combustiveis.map(c => ({ valor: c.nome, texto: c.nome })),
        "Todos"
    );
}

function carregarAnalitico() {
    // O combustível escolhido é lido ANTES de refazer a lista: refazer o
    // select volta a escolha para "Todos", e o filtro nunca era aplicado.
    const combustivel = document.getElementById("analiticoCombustivel").value;
    preencherSelectsAnalitico();
    const selComb = document.getElementById("analiticoCombustivel");
    if (selComb && [...selComb.options].some(o => o.value === combustivel)) selComb.value = combustivel;
    const inicio      = document.getElementById("analiticoInicio").value;
    const fim         = document.getElementById("analiticoFim").value;

    const labelPeriodo = document.getElementById("analiticoPeriodoLabel");
    if (labelPeriodo) {
        if (!inicio && !fim) {
            labelPeriodo.style.display = "block";
            labelPeriodo.innerHTML = '<p class="dica mb-3">Nenhum período selecionado: exibindo <strong>todo o histórico</strong>.</p>';
        } else {
            labelPeriodo.style.display = "none";
        }
    }

    const lancamentos = db.lancamentos.filter(l => {
        // Funil único das sete abas: quem não está ativo não entra em
        // nenhuma delas, nem nos KPIs, nem na evolução de preços.
        if (!lancamentoAtivo(l)) return false;
        // Filtro global por empresa (se ativo)
        if (empresaFiltroGlobal && l.empresa !== empresaFiltroGlobal) return false;
        // Pela emissão (rodada 11, decisão do dono): o Analítico é de gasto e
        // preço, e o valor é da compra na data em que a nota foi emitida.
        const emissao = dataEmissaoDe(l);
        if (inicio && emissao < inicio) return false;
        if (fim    && emissao > fim)    return false;
        return true;
    });

    const dados = calcularDadosAnalitico(lancamentos, combustivel);
    _dadosAnaliticoAtual = dados;
    renderKPIs(dados);
    renderAbaMensal(dados);
    renderAbaMotoristas(dados);
    renderAbaVeiculos(dados);
    renderAbaCombustivel(dados);
    renderAbaDistribuicao(dados);
    renderAbaEvolucaoPrecos(dados);
    renderAbaDescarga();
}

function calcularDadosAnalitico(lancamentos, filtroCombustivel) {
    const mensal = {}, porMotorista = {}, porVeiculo = {}, porCombustivel = {};
    let totalGasto = 0, totalLitros = 0;
    // Litros faturados: o denominador do preço de compra (17/09/2026).
    let totalLitrosNota = 0;
    const numNotas = lancamentos.length;

    // Para evolução de preços
    const precosPorMes = {};

    lancamentos.forEach(l => {
        // Com um combustível escolhido, a nota que não tem esse combustível
        // não conta como nota nem como viagem: antes contava, e a linha dizia
        // "12 viagens" ao lado dos litros de 3.
        if (filtroCombustivel && !(l.itens || []).some(i => i.tipo === filtroCombustivel)) return;

        const mesKey = dataEmissaoDe(l) ? dataEmissaoDe(l).slice(0, 7) : "desconhecido";
        if (!mensal[mesKey]) mensal[mesKey] = { mes: mesKey, notas: 0, litros: 0, litrosNota: 0, gasto: 0 };
        mensal[mesKey].notas++;

        const mot = l.motorista || "(sem motorista)";
        if (!porMotorista[mot]) porMotorista[mot] = { nome: mot, viagens: 0, litros: 0, litrosNota: 0, gasto: 0 };
        porMotorista[mot].viagens++;

        const vei = l.placa || "(sem placa)";
        if (!porVeiculo[vei]) porVeiculo[vei] = { nome: vei, viagens: 0, litros: 0, litrosNota: 0, gasto: 0 };
        porVeiculo[vei].viagens++;

        (l.itens || []).forEach(item => {
            if (filtroCombustivel && item.tipo !== filtroCombustivel) return;

            // Volume agregado segue o critério único (descarga quando houver);
            // o preço unitário permanece sobre a carga faturada da nota.
            const litros      = _litrosItem(item);
            const litrosNota  = item.qtd   || 0;
            const gasto       = item.total || 0;
            const preco       = litrosNota > 0 ? gasto / litrosNota : 0;

            totalGasto  += gasto;
            totalLitros += litros;
            totalLitrosNota += litrosNota;
            mensal[mesKey].litros     += litros;
            mensal[mesKey].litrosNota += litrosNota;
            mensal[mesKey].gasto      += gasto;
            porMotorista[mot].litros     += litros;
            porMotorista[mot].litrosNota += litrosNota;
            porMotorista[mot].gasto      += gasto;
            porVeiculo[vei].litros   += litros;
            porVeiculo[vei].litrosNota += litrosNota;
            porVeiculo[vei].gasto    += gasto;

            const tipo = item.tipo || "Desconhecido";
            if (!porCombustivel[tipo]) {
                porCombustivel[tipo] = { nome: tipo, notas: 0, litros: 0, litrosNota: 0, gasto: 0, precoMin: Infinity, precoMax: -Infinity };
            }
            porCombustivel[tipo].notas++;
            porCombustivel[tipo].litros += litros;
            porCombustivel[tipo].litrosNota += litrosNota;
            porCombustivel[tipo].gasto  += gasto;
            if (preco > 0) {
                porCombustivel[tipo].precoMin = Math.min(porCombustivel[tipo].precoMin, preco);
                porCombustivel[tipo].precoMax = Math.max(porCombustivel[tipo].precoMax, preco);
            }

            // Evolução de preços: média PONDERADA pela carga faturada
            // (17/09/2026). Antes era média simples dos preços dos itens, e
            // uma nota de 5 mil litros pesava igual a uma de 30 mil, na
            // mesma tela em que a aba Por Combustível mostrava a ponderada.
            if (!precosPorMes[mesKey]) precosPorMes[mesKey] = {};
            if (!precosPorMes[mesKey][tipo]) precosPorMes[mesKey][tipo] = { gasto: 0, litrosNota: 0 };
            precosPorMes[mesKey][tipo].gasto      += gasto;
            precosPorMes[mesKey][tipo].litrosNota += litrosNota;
        });
    });

    // Processa preços por mês
    const mesesOrdenados = Object.keys(mensal).sort();
    const precosPorCombustivel = {};
    mesesOrdenados.forEach(mes => {
        const precosMes = precosPorMes[mes] || {};
        Object.entries(precosMes).forEach(([tipo, {gasto, litrosNota}]) => {
            if (!precosPorCombustivel[tipo]) precosPorCombustivel[tipo] = [];
            precosPorCombustivel[tipo].push({
                mes,
                precoMedio: litrosNota > 0 ? gasto / litrosNota : 0
            });
        });
    });

    return {
        totalGasto, totalLitros, numNotas, totalLitrosNota,
        // Preço de compra: sobre os litros faturados.
        custoMedio: totalLitrosNota > 0 ? totalGasto / totalLitrosNota : 0,
        mensal:         Object.values(mensal).sort((a, b) => a.mes.localeCompare(b.mes)),
        porMotorista:   Object.values(porMotorista).sort((a, b) => b.gasto - a.gasto),
        porVeiculo:     Object.values(porVeiculo).sort((a, b) => b.gasto - a.gasto),
        porCombustivel: Object.values(porCombustivel).sort((a, b) => b.litros - a.litros),
        precosPorCombustivel: precosPorCombustivel,
        meses: mesesOrdenados
    };
}

function renderKPIs(dados) {
    document.getElementById("kpiContainer").innerHTML = `
        <div class="kpi-card">
            <div class="kpi-valor">${dados.numNotas}</div>
            <div class="kpi-label">Notas</div>
        </div>
        <div class="kpi-card verde">
            <div class="kpi-valor">${kpiNum(fmtR(dados.totalGasto))}</div>
            <div class="kpi-label">Gasto no período</div>
        </div>
        <div class="kpi-card laranja">
            <div class="kpi-valor">${kpiNum(fmtL(dados.totalLitros))}</div>
            <div class="kpi-label">Litros</div>
        </div>
        <div class="kpi-card roxo" title="Preço médio de compra: valor das notas ÷ litros faturados nelas, no período filtrado pela emissão.">
            <div class="kpi-valor">${dados.custoMedio > 0 ? kpiNum(fmtRL(dados.custoMedio), false) : "—"}</div>
            <div class="kpi-label">Preço médio por litro</div>
            <div class="kpi-base">sobre ${fmtL(dados.totalLitrosNota || 0)} faturados</div>
        </div>
    `;
}

// ========== GRÁFICOS COM CHART.JS ==========

function destruirGraficos() {
    if (chartMensal) chartMensal.destroy();
    if (chartMotoristas) chartMotoristas.destroy();
    if (chartVeiculos) chartVeiculos.destroy();
    if (chartCombustivel) chartCombustivel.destroy();
    if (chartPizzaComb) chartPizzaComb.destroy();
    if (chartPizzaMotor) chartPizzaMotor.destroy();
    if (chartEvolucaoPrecos) chartEvolucaoPrecos.destroy();
    if (chartDescarga) chartDescarga.destroy();
}

/* ── ESTADO VAZIO DO GRÁFICO ─────────────────────────────────────────
   Nunca apagar o <canvas> com innerHTML no wrapper: ele não volta, e a
   passada seguinte COM dados chamava getContext num null. O TypeError
   estourava dentro de carregarAnalitico e as abas seguintes não rodavam, e
   a tela ficava misturando número novo com número velho até um F5.
   Reproduzido em 17/09/2026 no modo demonstração: período sem nota,
   Atualizar, período com nota, Atualizar.

   O aviso agora é um irmão do canvas, e o canvas só é escondido.
   renderAbaDistribuicao já fazia certo (guarda, sem apagar o wrapper). */
function _graficoVazio(idCanvas, msg) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas) return;
    const wrapper = canvas.closest(".grafico-wrapper") || canvas.parentElement;
    if (!wrapper) return;
    canvas.style.display = "none";
    let aviso = wrapper.querySelector(".grafico-vazio");
    if (!aviso) {
        aviso = document.createElement("p");
        aviso.className = "grafico-vazio";
        wrapper.appendChild(aviso);
    }
    aviso.textContent = msg;
    aviso.style.display = "";
    _acessoriosDoGrafico(wrapper, false);
}

/* O "Baixar PNG" e a nota do mês em andamento, que ficam logo depois do
   gráfico, só aparecem quando há gráfico. Com o aviso de "sem dados" eles
   ofereciam baixar uma imagem vazia (18/09/2026). */
function _acessoriosDoGrafico(wrapper, visiveis) {
    for (let el = wrapper.nextElementSibling; el; el = el.nextElementSibling) {
        if (el.classList.contains("acoes-grafico") || el.classList.contains("dica--legenda")) {
            el.style.display = visiveis ? "" : "none";
        } else if (!el.classList.contains("alerta-comparativo")) break;
    }
}

/* ── CLICAR NA BARRA ────────────────────────────────────────────────
   O gráfico responde "quanto", e a pergunta seguinte é sempre "quais
   notas". Até 17/09/2026 não havia nada clicável aqui: era ir ao
   Relatório e remontar o filtro à mão. O Chart.js entrega o índice da
   barra no clique; o resto é traduzir esse índice em filtro. O Relatório
   também filtra pela emissão, então o recorte é o mesmo. */
function _ligarCliqueGrafico(chart, rotulos, montarFiltro) {
    if (!chart) return;
    chart.options.onClick = (evento, elementos) => {
        if (!elementos || !elementos.length) return;
        const rotulo = rotulos[elementos[0].index];
        if (rotulo == null) return;
        irParaRelatorioFiltrado(montarFiltro(rotulo));
    };
    // Nada de mexer nos callbacks do tooltip aqui: `chart.options` é um
    // proxy do Chart.js e embrulhar o `afterLabel` a cada render entrava
    // em recursão infinita (RangeError, testado em 17/09/2026). O convite
    // ao clique fica no texto acima dos gráficos e no cursor.
    if (chart.canvas) chart.canvas.style.cursor = "pointer";
}

/** Devolve o canvas pronto para desenho (ou null se ele não existir). */
function _graficoPronto(idCanvas) {
    const canvas = document.getElementById(idCanvas);
    if (!canvas) return null;
    const wrapper = canvas.closest(".grafico-wrapper") || canvas.parentElement;
    const aviso = wrapper && wrapper.querySelector(".grafico-vazio");
    if (aviso) aviso.style.display = "none";
    canvas.style.display = "";
    if (wrapper) _acessoriosDoGrafico(wrapper, true);
    return canvas;
}

function renderAbaMensal(dados) {
    const tbody = document.getElementById("tabelaMensal");
    const meses = dados.mensal;
    if (meses.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="td-vazio">Sem dados para o período.</td></tr>`;
        _graficoVazio("graficoMensal", "Sem dados suficientes.");
        return;
    }
    tbody.innerHTML = meses.map((m, idx) => {
        const cm = m.litrosNota > 0 ? m.gasto / m.litrosNota : 0;
        const varBadge = idx > 0 ? badgeVariacao(cm, meses[idx-1].litrosNota > 0 ? meses[idx-1].gasto/meses[idx-1].litrosNota : 0) : "";
        return `<tr>
            <td>${nomeMes(m.mes)}</td><td>${m.notas}</td><td>${fmtL(m.litros)}</td>
            <td>${fmtR(m.gasto)}</td><td>${cm > 0 ? fmtRL(cm) : "—"}</td>
            <td>${varBadge || "—"}</td>
        </tr>`;
    }).join("");
    
    const canvas = _graficoPronto("graficoMensal");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (chartMensal) chartMensal.destroy();
    const colors = getChartColors();
    chartMensal = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: meses.map(m => _rotuloMesGrafico(m.mes)),
            datasets: [{
                label: metricaAtual === 'gasto' ? 'Gasto Total (R$)' : 'Litros Totais',
                data: meses.map(m => metricaAtual === 'gasto' ? m.gasto : m.litros),
                backgroundColor: colors.primary + '80',
                borderColor: colors.primary,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => formatarTooltipValor(ctx.raw, metricaAtual === 'gasto' ? 'R$' : 'L')
                    }
                }
            },
            scales: {
                y: { 
                    ticks: {
                        callback: (val) => metricaAtual === 'gasto' ? fmtEixoR(val) : fmtEixoL(val),
                        color: colors.text
                    },
                    grid: { color: colors.grid }
                },
                x: { ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } }
            }
        }
    });
    _ligarCliqueGrafico(chartMensal, meses.map(m => m.mes), mes => _mesParaPeriodo(mes));
}

function renderAbaMotoristas(dados) {
    const tbody = document.getElementById("tabelaMotoristas");
    const lista = dados.porMotorista;
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="td-vazio">Sem dados.</td></tr>`;
        _graficoVazio("graficoMotoristas", "Sem dados.");
        return;
    }
    tbody.innerHTML = lista.map(m => {
        const cm  = m.litrosNota > 0 ? m.gasto/m.litrosNota : 0;
        const pct = dados.totalGasto > 0 ? m.gasto/dados.totalGasto*100 : 0;
        return `<tr>
            <td>${escapeHtml(m.nome)}</td><td>${m.viagens}</td><td>${fmtL(m.litros)}</td>
            <td>${fmtR(m.gasto)}</td><td>${cm>0?fmtRL(cm):"—"}</td>
            <td class="celula-pct">${fmtPct(pct)}<div class="barra-progresso"><div class="barra-progresso-fill" style="width:${pct}%"></div></div></td>
        </tr>`;
    }).join("");
    
    const canvas = _graficoPronto("graficoMotoristas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (chartMotoristas) chartMotoristas.destroy();
    const colors = getChartColors();
    chartMotoristas = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: lista.map(m => m.nome.length > 15 ? m.nome.substring(0,12)+'…' : m.nome),
            datasets: [{
                label: metricaAtual === 'gasto' ? 'Gasto (R$)' : 'Litros',
                data: lista.map(m => metricaAtual === 'gasto' ? m.gasto : m.litros),
                backgroundColor: colors.success + '80',
                borderColor: colors.success,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => formatarTooltipValor(ctx.raw, metricaAtual === 'gasto' ? 'R$' : 'L')
                    }
                }
            },
            scales: {
                y: { 
                    ticks: {
                        callback: (val) => metricaAtual === 'gasto' ? fmtEixoR(val) : fmtEixoL(val),
                        color: colors.text
                    },
                    grid: { color: colors.grid }
                },
                x: { ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } }
            }
        }
    });
    _ligarCliqueGrafico(chartMotoristas, lista.map(m => m.nome), nome => ({ motorista: nome }));
}

function renderAbaVeiculos(dados) {
    const tbody = document.getElementById("tabelaVeiculos");
    const lista = dados.porVeiculo;
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="td-vazio">Sem dados.</td></tr>`;
        _graficoVazio("graficoVeiculos", "Sem dados.");
        return;
    }
    tbody.innerHTML = lista.map(v => {
        const cm  = v.litrosNota > 0 ? v.gasto/v.litrosNota : 0;
        const pct = dados.totalGasto > 0 ? v.gasto/dados.totalGasto*100 : 0;
        return `<tr>
            <td>${escapeHtml(v.nome)}</td><td>${v.viagens}</td><td>${fmtL(v.litros)}</td>
            <td>${fmtR(v.gasto)}</td><td>${cm>0?fmtRL(cm):"—"}</td>
            <td class="celula-pct">${fmtPct(pct)}<div class="barra-progresso"><div class="barra-progresso-fill" style="width:${pct}%"></div></div></td>
        </tr>`;
    }).join("");
    
    const canvas = _graficoPronto("graficoVeiculos");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (chartVeiculos) chartVeiculos.destroy();
    const colors = getChartColors();
    chartVeiculos = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: lista.map(v => v.nome.length > 10 ? v.nome.substring(0,8)+'…' : v.nome),
            datasets: [{
                label: metricaAtual === 'gasto' ? 'Gasto (R$)' : 'Litros',
                data: lista.map(v => metricaAtual === 'gasto' ? v.gasto : v.litros),
                backgroundColor: colors.warning + '80',
                borderColor: colors.warning,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => formatarTooltipValor(ctx.raw, metricaAtual === 'gasto' ? 'R$' : 'L')
                    }
                }
            },
            scales: {
                y: { 
                    ticks: {
                        callback: (val) => metricaAtual === 'gasto' ? fmtEixoR(val) : fmtEixoL(val),
                        color: colors.text
                    },
                    grid: { color: colors.grid }
                },
                x: { ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } }
            }
        }
    });
    _ligarCliqueGrafico(chartVeiculos, lista.map(v => v.nome), placa => ({ placa }));
}

function renderAbaCombustivel(dados) {
    const tbody = document.getElementById("tabelaCombustivel");
    const lista = dados.porCombustivel;
    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="td-vazio">Sem dados.</td></tr>`;
        _graficoVazio("graficoCombustivel", "Sem dados.");
        return;
    }
    tbody.innerHTML = lista.map(c => {
        const pm = c.litrosNota > 0 ? c.gasto/c.litrosNota : 0;
        const mm = c.precoMin !== Infinity ? `${fmtRL(c.precoMin)} / ${fmtRL(c.precoMax)}` : "—";
        return `<tr>
            <td>${escapeHtml(c.nome)}</td><td>${c.notas}</td><td>${fmtL(c.litros)}</td>
            <td>${fmtR(c.gasto)}</td><td>${pm>0?fmtRL(pm):"—"}</td><td>${mm}</td>
        </tr>`;
    }).join("");
    
    const canvas = _graficoPronto("graficoCombustivel");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (chartCombustivel) chartCombustivel.destroy();
    const colors = getChartColors();
    chartCombustivel = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: lista.map(c => c.nome),
            datasets: [{
                label: metricaAtual === 'gasto' ? 'Gasto (R$)' : 'Litros',
                data: lista.map(c => metricaAtual === 'gasto' ? c.gasto : c.litros),
                // Cor fixa de cada combustível, a mesma do resto do site;
                // antes as quatro barras eram azuis.
                backgroundColor: lista.map(c => corDoCombustivel(c.nome) + 'cc'),
                borderColor: lista.map(c => corDoCombustivel(c.nome)),
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => formatarTooltipValor(ctx.raw, metricaAtual === 'gasto' ? 'R$' : 'L')
                    }
                }
            },
            scales: {
                y: { 
                    ticks: {
                        callback: (val) => metricaAtual === 'gasto' ? fmtEixoR(val) : fmtEixoL(val),
                        color: colors.text
                    },
                    grid: { color: colors.grid }
                },
                x: { ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } }
            }
        }
    });
    _ligarCliqueGrafico(chartCombustivel, lista.map(c => c.nome), comb => ({ combustivel: comb }));
}


function renderAbaDistribuicao(dados) {
    const canvasComb = _graficoPronto("graficoPizzaCombustivel");
    const canvasMotor = _graficoPronto("graficoPizzaMotoristas");
    if (!canvasComb || !canvasMotor) return;

    const unidade = metricaAtual === 'gasto' ? 'R$' : 'L';
    const fmtValor = v => metricaAtual === 'gasto' ? fmtR(v) : fmtL(v);

    if (!dados.porCombustivel.length) {
        if (chartPizzaComb)  { chartPizzaComb.destroy();  chartPizzaComb = null; }
        if (chartPizzaMotor) { chartPizzaMotor.destroy(); chartPizzaMotor = null; }
        // As outras seis abas chamam `_graficoVazio` aqui; esta deixava as duas
        // telas do anel em branco, com o botão "Baixar PNG" ainda ligado, em vez
        // de dizer que não há dados. (21/09/2026)
        _graficoVazio("graficoPizzaCombustivel", "Nenhuma compra emitida no período.");
        _graficoVazio("graficoPizzaMotoristas",  "Nenhuma compra emitida no período.");
        document.querySelectorAll('#aba-distribuicao .distribuicao-centro strong').forEach(el => el.textContent = '—');
        document.querySelectorAll('#aba-distribuicao .distribuicao-lista').forEach(ul =>
            ul.innerHTML = '<li class="distribuicao-vazia">Nenhuma compra emitida no período.</li>');
        return;
    }
    const topCinco = lista => {
        let d = lista.slice().sort((a, b) => b.value - a.value);
        if (d.length > 5) {
            const outros = d.slice(5).reduce((acc, x) => acc + x.value, 0);
            d = d.slice(0, 5).concat([{ label: 'Outros', value: outros }]);
        }
        return d;
    };

    const combData = topCinco(dados.porCombustivel.map(c => ({
        label: c.nome, value: metricaAtual === 'gasto' ? c.gasto : c.litros })));
    const motorData = topCinco(dados.porMotorista.map(m => ({
        label: m.nome, value: metricaAtual === 'gasto' ? m.gasto : m.litros })));

    // Anel com o total no meio e, ao lado, cada fatia com valor e
    // porcentagem, o mesmo desenho do Dashboard. As pizzas soltas só davam
    // o número passando o mouse (18/09/2026).
    const coresMotor = ['#a02828', '#10b981', '#f59e0b', '#3b82f6', '#a855f7', '#64748b'];
    const desenhar = (canvas, antigo, itens, cores) => {
        if (antigo) antigo.destroy();
        const total = itens.reduce((s, d) => s + d.value, 0);
        const pct = v => fmtPct(total > 0 ? v / total * 100 : 0);
        const cartao = canvas.closest('.distribuicao-cartao');
        if (cartao) {
            const centro = cartao.querySelector('.distribuicao-centro strong');
            if (centro) centro.textContent = fmtValor(total);
            const lista = cartao.querySelector('.distribuicao-lista');
            if (lista) lista.innerHTML = itens.map((d, i) => `<li>
                <span class="distribuicao-cor" style="background:${cores[i]}"></span>
                <span class="distribuicao-nome" title="${escapeHtml(d.label)}">${escapeHtml(d.label)}</span>
                <span class="distribuicao-valor">${fmtValor(d.value)}</span>
                <span class="distribuicao-pct">${pct(d.value)}</span>
            </li>`).join('');
        }
        return new Chart(canvas.getContext('2d'), {
            type: 'doughnut',
            data: {
                labels: itens.map(d => d.label),
                datasets: [{
                    data: itens.map(d => d.value),
                    backgroundColor: cores,
                    borderColor: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || 'transparent',
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '68%',
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `${ctx.label}: ${formatarTooltipValor(ctx.raw, unidade)} (${pct(ctx.raw)})`
                        }
                    }
                }
            }
        });
    };

    // Cor fixa por combustível, a mesma de todas as telas.
    chartPizzaComb  = desenhar(canvasComb,  chartPizzaComb,  combData,  combData.map(d => corDoCombustivel(d.label)));
    chartPizzaMotor = desenhar(canvasMotor, chartPizzaMotor, motorData, motorData.map((d, i) => coresMotor[i % coresMotor.length]));
}

// Nova aba: Evolução de Preços
function renderAbaEvolucaoPrecos(dados) {
    const canvas = document.getElementById("graficoEvolucaoPrecos");
    if (!canvas) return;

    const precosPorComb = dados.precosPorCombustivel;
    const meses = dados.meses;

    if (Object.keys(precosPorComb).length === 0 || meses.length < 2) {
        _graficoVazio("graficoEvolucaoPrecos", "Dados insuficientes para evolução de preços.");
        _alertaVariacaoPreco(null);
        return;
    }

    _graficoPronto("graficoEvolucaoPrecos");

    const colors = getChartColors();
    const datasets = [];
    const combustiveis = Object.keys(precosPorComb).sort(compararCombustiveis);

    /* A MÉDIA GERAL entra como mais uma linha (22/09/2026), e com ela a
       aba "Comparativo" deixou de ter razão de existir: ela era este mesmo
       gráfico com esta única linha.

       Tracejada e mais grossa de propósito: ela não é "mais um
       combustível", é o resultado de todos juntos, e no meio das outras
       precisa se distinguir sem depender só da cor. `order: -1` a deixa
       por cima das demais, e fora da ordem alfabética dos tipos.

       A conta é a mesma do resto do sistema: gasto dividido pelos litros
       FATURADOS do mês, não média simples dos preços das notas. */
    const mediaDoMes = {};
    (dados.mensal || []).forEach(m => {
        mediaDoMes[m.mes] = m.litrosNota > 0 ? m.gasto / m.litrosNota : null;
    });
    const custosMedias = meses.map(mes => mediaDoMes[mes] ?? null);
    if (custosMedias.some(v => v > 0)) {
        datasets.push({
            label: "Média geral",
            data: custosMedias,
            borderColor: colors.text,
            backgroundColor: "transparent",
            borderDash: [6, 4],
            borderWidth: 2.5,
            tension: 0.1,
            pointRadius: 3,
            spanGaps: true,
            order: -1
        });
    }

    combustiveis.forEach((tipo, _idx) => {
        const dadosTipo = precosPorComb[tipo];
        // Preenche todos os meses, mesmo os que não têm dados (null)
        const valores = meses.map(mes => {
            const registro = dadosTipo.find(d => d.mes === mes);
            return registro ? registro.precoMedio : null;
        });
        datasets.push({
            label: tipo,
            data: valores,
            borderColor: corDoCombustivel(tipo),
            backgroundColor: 'transparent',
            tension: 0.2,
            pointRadius: 4,
            spanGaps: true
        });
    });

    if (chartEvolucaoPrecos) chartEvolucaoPrecos.destroy();
    const ctx = canvas.getContext("2d");
    chartEvolucaoPrecos = new Chart(ctx, {
        type: 'line',
        data: {
            labels: meses.map(m => nomeMes(m)),
            datasets: datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                // Clicar num combustível da legenda ISOLA a linha dele;
                // clicar de novo volta todas. O padrão do Chart.js só
                // escondia a clicada, e com quatro linhas o que se quer
                // é ver uma sozinha (18/09/2026).
                legend: {
                    labels: { color: colors.text, usePointStyle: true, pointStyle: 'line', boxWidth: 28, padding: 16 },
                    onClick: (e, item, legend) => {
                        const ch = legend.chart;
                        const sozinha = ch.data.datasets.every((ds, i) =>
                            i === item.datasetIndex ? ch.isDatasetVisible(i) : !ch.isDatasetVisible(i));
                        ch.data.datasets.forEach((ds, i) =>
                            ch.setDatasetVisibility(i, sozinha ? true : i === item.datasetIndex));
                        ch.update();
                    }
                },
                tooltip: {
                    callbacks: {
                        label: (ctx) => `${ctx.dataset.label}: ${ctx.raw ? fmtRL(ctx.raw) : '—'}`
                    }
                }
            },
            scales: {
                y: { 
                    ticks: { callback: (val) => fmtR(val), color: colors.text },
                    grid: { color: colors.grid }
                },
                x: { ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } }
            }
        }
    });

    _alertaVariacaoPreco(custosMedias);
}

/* O aviso de que o custo médio subiu ou caiu no último mês. Era a única
   coisa que a aba "Comparativo" tinha e esta não, então veio junto quando
   as duas viraram uma (22/09/2026). O corte de 1% é o mesmo de antes:
   abaixo disso é ruído de composição de compra, não tendência. */
function _alertaVariacaoPreco(custosMedias) {
    const alerta = document.getElementById("alertaComparativo");
    if (!alerta) return;
    const validos = (custosMedias || []).filter(v => v > 0);
    if (validos.length < 2) { alerta.style.display = "none"; return; }
    const ultimo   = validos[validos.length - 1];
    const anterior = validos[validos.length - 2];
    const diff = (ultimo - anterior) / anterior * 100;
    if (Math.abs(diff) < 1) { alerta.style.display = "none"; return; }
    alerta.style.display = "block";
    if (diff > 0) {
        alerta.innerHTML = `<strong>Atenção:</strong> o custo médio subiu <strong>${fmtPct(diff)}</strong> no último mês.`;
        alerta.className = "alerta-comparativo alerta-comparativo--subiu";
    } else {
        alerta.innerHTML = `<strong>Boa notícia:</strong> o custo médio caiu <strong>${fmtPct(Math.abs(diff))}</strong> no último mês.`;
        alerta.className = "alerta-comparativo alerta-comparativo--caiu";
    }
}

/** Mês no eixo dos gráficos; o mês em andamento ganha "*": a barra dele é
 *  menor só porque o mês ainda não acabou. */
/* ── ENTRADAS PELA DESCARGA (02/12/2026, pedido do dono) ─────────────
   Quanto entrou de cada combustível pela DATA DA DESCARGA. O resto do
   Analítico é pela emissão (gasto e preço); esta aba tem período próprio
   e não mexe nos outros números. Volume pelo critério único
   (`_litrosItem`: descarregado quando houver); "Litros da nota" é a carga
   faturada, para a diferença ficar à vista. */
function filtroRapidoDescarga(periodo) {
    const hoje = new Date();
    let inicio, fim = _isoLocal(hoje);
    if (periodo === 'mes') {
        inicio = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
    } else if (periodo === 'mes_anterior') {
        inicio = _isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1));
        fim    = _isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 0));
    } else if (periodo === 'ano') {
        inicio = `${hoje.getFullYear()}-01-01`;
    } else return;
    document.getElementById("analiticoDescargaInicio").value = inicio;
    document.getElementById("analiticoDescargaFim").value = fim;
    renderAbaDescarga();
}

function _calcularEntradasDescarga(inicio, fim, filtroCombustivel) {
    const porComb = {}, porMes = {};
    let totalLitros = 0, totalLitrosNota = 0, totalValor = 0, numNotas = 0;
    db.lancamentos.forEach(l => {
        if (!lancamentoAtivo(l)) return;
        if (empresaFiltroGlobal && l.empresa !== empresaFiltroGlobal) return;
        const data = dataDescargaDe(l);
        if (!data) return;
        if (inicio && data < inicio) return;
        if (fim    && data > fim)    return;
        const itens = (l.itens || []).filter(i => !filtroCombustivel || i.tipo === filtroCombustivel);
        if (!itens.length) return;
        numNotas++;
        const mes = data.slice(0, 7);
        const tiposDaNota = new Set();
        itens.forEach(item => {
            const tipo = item.tipo || "Desconhecido";
            const litros = _litrosItem(item);
            const litrosNota = item.qtd || 0;
            const valor = item.total || 0;
            if (!porComb[tipo]) porComb[tipo] = { nome: tipo, notas: 0, litros: 0, litrosNota: 0, valor: 0 };
            if (!tiposDaNota.has(tipo)) { porComb[tipo].notas++; tiposDaNota.add(tipo); }
            porComb[tipo].litros     += litros;
            porComb[tipo].litrosNota += litrosNota;
            porComb[tipo].valor      += valor;
            if (!porMes[mes]) porMes[mes] = {};
            porMes[mes][tipo] = (porMes[mes][tipo] || 0) + litros;
            totalLitros += litros; totalLitrosNota += litrosNota; totalValor += valor;
        });
    });
    return {
        porCombustivel: Object.values(porComb).sort((a, b) => b.litros - a.litros),
        porMes, meses: Object.keys(porMes).sort(),
        totalLitros, totalLitrosNota, totalValor, numNotas
    };
}

function _fmtDiferencaL(v) {
    const r = Math.round(v);
    if (r === 0) return "0 L";
    return (r > 0 ? "+" : "") + fmtL(r);
}

function renderAbaDescarga() {
    const tbody = document.getElementById("tabelaDescargaCombustivel");
    if (!tbody) return;
    const inicio = document.getElementById("analiticoDescargaInicio").value;
    const fim    = document.getElementById("analiticoDescargaFim").value;
    const combustivel = document.getElementById("analiticoCombustivel")?.value || "";
    const d = _calcularEntradasDescarga(inicio, fim, combustivel);

    const label = document.getElementById("descargaPeriodoLabel");
    if (label) {
        const periodo = !inicio && !fim ? "<strong>todo o histórico</strong>"
            : `descarga ${inicio ? "de " + formatarData(inicio) : ""} ${fim ? "até " + formatarData(fim) : ""}`.replace(/\s+/g, " ").trim();
        label.innerHTML = `<p class="dica mb-3">Exibindo ${periodo}${combustivel ? ", só " + escapeHtml(combustivel) : ""}: ${d.numNotas} nota(s), ${fmtL(d.totalLitros)} descarregados.</p>`;
    }

    const cabeca = document.getElementById("cabecaDescargaMensal");
    const corpoMes = document.getElementById("tabelaDescargaMensal");
    if (!d.porCombustivel.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="td-vazio">Nenhuma descarga no período.</td></tr>`;
        if (cabeca) cabeca.innerHTML = "";
        if (corpoMes) corpoMes.innerHTML = "";
        _graficoVazio("graficoDescarga", "Nenhuma descarga no período.");
        return;
    }

    tbody.innerHTML = d.porCombustivel.map(c => `<tr>
            <td>${escapeHtml(c.nome)}</td><td>${c.notas}</td><td>${fmtL(c.litros)}</td>
            <td>${fmtL(c.litrosNota)}</td><td>${_fmtDiferencaL(c.litros - c.litrosNota)}</td><td>${fmtR(c.valor)}</td>
        </tr>`).join("") + `<tr class="linha-total">
            <td><strong>Total</strong></td><td><strong>${d.numNotas}</strong></td><td><strong>${fmtL(d.totalLitros)}</strong></td>
            <td><strong>${fmtL(d.totalLitrosNota)}</strong></td><td><strong>${_fmtDiferencaL(d.totalLitros - d.totalLitrosNota)}</strong></td><td><strong>${fmtR(d.totalValor)}</strong></td>
        </tr>`;

    // Tabela mês a mês: uma coluna por combustível, mais o total.
    const tipos = d.porCombustivel.map(c => c.nome);
    if (cabeca) cabeca.innerHTML = `<tr><th>Mês da descarga</th>${tipos.map(t => `<th>${escapeHtml(t)}</th>`).join("")}<th>Total</th></tr>`;
    if (corpoMes) corpoMes.innerHTML = d.meses.map(mes => {
        const linha = d.porMes[mes];
        const total = tipos.reduce((s, t) => s + (linha[t] || 0), 0);
        return `<tr><td>${nomeMes(mes)}</td>${tipos.map(t => `<td>${fmtL(linha[t] || 0)}</td>`).join("")}<td><strong>${fmtL(total)}</strong></td></tr>`;
    }).join("");

    // Aba escondida: o Chart.js desenharia com largura zero. O trocarAba
    // chama de novo quando ela aparece.
    const aba = document.getElementById("aba-descarga");
    if (aba && aba.style.display === "none") return;
    const canvas = _graficoPronto("graficoDescarga");
    if (!canvas) return;
    if (chartDescarga) chartDescarga.destroy();
    const colors = getChartColors();
    chartDescarga = new Chart(canvas.getContext("2d"), {
        type: 'bar',
        data: {
            labels: d.meses.map(m => _rotuloMesGrafico(m)),
            datasets: tipos.map(t => ({
                label: t,
                data: d.meses.map(m => d.porMes[m][t] || 0),
                backgroundColor: corDoCombustivel(t) + 'cc',
                borderColor: corDoCombustivel(t),
                borderWidth: 1
            }))
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: true, labels: { color: colors.text } },
                tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatarTooltipValor(ctx.raw, 'L')}` } }
            },
            scales: {
                x: { stacked: true, ticks: { color: colors.text, maxRotation: 45, minRotation: 0 } },
                y: { stacked: true, ticks: { callback: (val) => fmtEixoL(val), color: colors.text }, grid: { color: colors.grid } }
            }
        }
    });
    // Clique: Histórico filtrado pela DESCARGA naquele mês (dentro do período).
    _ligarCliqueGrafico(chartDescarga, d.meses, mes => {
        const p = _mesParaPeriodo(mes);
        return {
            descargaInicio: inicio && inicio > p.inicio ? inicio : p.inicio,
            descargaFim:    fim && fim < p.fim ? fim : p.fim,
            combustivel
        };
    });
}


function _rotuloMesGrafico(mes) {
    return mes === _hojeISO().slice(0, 7) ? nomeMes(mes) + "*" : nomeMes(mes);
}

function badgeVariacao(atual, anterior) {
    if (anterior <= 0) return "";
    const diff = (atual - anterior) / anterior * 100;
    if (Math.abs(diff) < 0.01) return `<span class="badge-var igual">= 0%</span>`;
    if (diff > 0) return `<span class="badge-var alta">▲ +${fmtPct(diff)}</span>`;
    return `<span class="badge-var baixa">▼ ${fmtPct(diff)}</span>`;
}

function trocarAba(nomeAba, botao) {
    document.querySelectorAll(".aba-conteudo").forEach(a => a.style.display = "none");
    document.querySelectorAll(".aba-btn").forEach(b => b.classList.remove("ativa"));
    document.getElementById("aba-" + nomeAba).style.display = "block";
    botao.classList.add("ativa");
    // Re-renderiza gráficos após o bloco ficar visível
    if (_dadosAnaliticoAtual) {
        requestAnimationFrame(() => {
            if (nomeAba === "mensal")      renderAbaMensal(_dadosAnaliticoAtual);
            if (nomeAba === "motoristas")  renderAbaMotoristas(_dadosAnaliticoAtual);
            if (nomeAba === "veiculos")    renderAbaVeiculos(_dadosAnaliticoAtual);
            if (nomeAba === "combustivel") renderAbaCombustivel(_dadosAnaliticoAtual);
            if (nomeAba === "distribuicao") renderAbaDistribuicao(_dadosAnaliticoAtual);
            if (nomeAba === "evolucaoPrecos") renderAbaEvolucaoPrecos(_dadosAnaliticoAtual);
            if (nomeAba === "descarga") renderAbaDescarga();
        });
    }
}

// Inicializa os botões de métrica quando a página carregar
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(inicializarBotoesMetrica, 500);
});