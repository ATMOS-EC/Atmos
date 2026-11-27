// Configuração dinâmica da API (Localhost x Vercel/Produção)
const isLocalhost =
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1" ||
    window.location.protocol === "file:";

const prodApiBase = (window.ATMOS_CONFIG && window.ATMOS_CONFIG.PROD_API_URL) || "https://atmos-jio7.onrender.com";
const localApiBase = (window.ATMOS_CONFIG && window.ATMOS_CONFIG.LOCAL_API_URL) || "http://127.0.0.1:8000";

let backendBase = (window.ATMOS_CONFIG && window.ATMOS_CONFIG.LOCAL_API_URL)
    ? (isLocalhost ? localApiBase : prodApiBase)
    : (isLocalhost ? "http://127.0.0.1:8000" : prodApiBase);

let API_URL = `${backendBase.replace(/\/+$/, "")}/api`;


/*configurações*/

const REGRAS_ALERTAS = {
    quedaPressao: { limite: 6 },
    qualidadeAr: { limite: 100 },
    calorSeco: { temperatura: 35, umidade: 30 },
    ondaCalor: { temperatura: 35, leituras: 3 }
};

const LOCALIZACOES_PREDEFINIDAS = [
    {
        id: 1,
        nome: "Casa do Davi - Campo Limpo",
        latitude: -23.640000,
        longitude: -46.770444,
        referencia_dms: "23°38'24.0\"S 46°46'13.6\"W"
    },
    {
        id: 2,
        nome: "Casa do José - Interlagos",
        latitude: -23.662900,
        longitude: -46.684200,
        referencia_dms: "-23,6629 / -46,6842"
    }
];

const STORAGE_LOCAL_ATIVA_ID = "atmos_local_ativa_fixa_v1";
const STORAGE_MAPA_LEITURAS = "atmos_leituras_local_fixa_map_v1";

let dadosAtuaisBrutos = null;
let dadosAtuais = null;
let historicoBruto = [];
let historico = [];
let alertas = [];
const graficos = {};

let localizacoesCadastradas = LOCALIZACOES_PREDEFINIDAS.map((loc, idx) => ({
    ...loc,
    ativa: idx === 0,
    total_leituras: 0
}));
let localizacaoAtivaSite = localizacoesCadastradas[0];
let rotaLocalizacoesIndisponivel = false;
let filtroLocalizacaoSelecionado = "todas";
let inicializacaoHistoricoLocalConcluida = false;

/*mapa*/

let mapa = null;
let marcadorEstacao = null;

/*funçoes auxilires*/

function pegarElemento(id) {
    return document.getElementById(id);
}

function texto(id, valor) {
    const elemento = pegarElemento(id);

    if (elemento) {
        elemento.textContent = valor;
    }
}

function mostrar(id, mostrar = true) {
    const elemento = pegarElemento(id);

    if (elemento) {
        if (mostrar) {
            elemento.style.display = "";
        } else {
            elemento.style.display = "none";
        }
    }
}

function normalizarQualidadeAr(valor) {
    const n = Number(valor);
    if (!Number.isFinite(n)) {
        return NaN;
    }
    if (n > 150) {
        return Number(((Math.min(Math.max(n, 0), 4095) / 4095) * 120).toFixed(1));
    }
    return n;
}

function numero(valor, casas = 1) {
    const numero = Number(valor);

    if (Number.isFinite(numero)) {
        return numero.toFixed(casas);
    }

    return "--";
}

function formatarDataHora(data) {
    if (!data) {
        return "--";
    }

    const dataFormatada = new Date(data);

    if (Number.isNaN(dataFormatada.getTime())) {
        return "--";
    }

    return dataFormatada.toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short"
    });
}

function formatarHora(data) {
    if (!data) {
        return "--";
    }

    const dataFormatada = new Date(data);

    if (Number.isNaN(dataFormatada.getTime())) {
        return "--";
    }

    return dataFormatada.toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit"
    });
}

function escaparHTML(valor) {
    return String(valor ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function extrairDataISO(data) {
    if (!data) {
        return null;
    }

    if (typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.trim())) {
        return data.trim();
    }

    const d = new Date(data);
    if (Number.isNaN(d.getTime())) {
        return null;
    }

    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, "0");
    const dia = String(d.getDate()).padStart(2, "0");
    return `${ano}-${mes}-${dia}`;
}

function formatarDataISO(dataISO) {
    if (!dataISO || !/^\d{4}-\d{2}-\d{2}$/.test(dataISO)) {
        return "--";
    }
    const [ano, mes, dia] = dataISO.split("-");
    return `${dia}/${mes}/${ano}`;
}

function hojeISO() {
    return extrairDataISO(new Date());
}

async function enviarJSON(url, metodo, corpo = null) {
    const opcoes = {
        method: metodo,
        headers: {
            "Content-Type": "application/json"
        }
    };
    if (corpo !== null) {
        opcoes.body = JSON.stringify(corpo);
    }

    try {
        const resposta = await fetch(url, opcoes);
        if (!resposta.ok) {
            const erroHttp = new Error(`Erro HTTP ${resposta.status}`);
            erroHttp.status = resposta.status;
            throw erroHttp;
        }
        return await resposta.json();
    } catch (erro) {
        if (
            !erro.status &&
            (url.includes("127.0.0.1:8000") || url.includes("localhost:8000")) &&
            prodApiBase
        ) {
            const fallbackUrl = url.replace(
                /https?:\/\/(127\.0\.0\.1|localhost):8000/,
                prodApiBase.replace(/\/+$/, "")
            );
            const respostaFallback = await fetch(fallbackUrl, opcoes);
            if (!respostaFallback.ok) {
                const erroFallback = new Error(`Erro HTTP ${respostaFallback.status}`);
                erroFallback.status = respostaFallback.status;
                throw erroFallback;
            }
            backendBase = prodApiBase;
            API_URL = `${backendBase.replace(/\/+$/, "")}/api`;
            return await respostaFallback.json();
        }
        throw erro;
    }
}

async function buscarJSON(url) {
    const separador = url.includes("?") ? "&" : "?";
    const urlComBuster = `${url}${separador}_t=${Date.now()}`;
    const opcoes = {
        cache: "no-store",
        headers: {
            "Cache-Control": "no-cache",
            "Pragma": "no-cache"
        }
    };
    try {
        const resposta = await fetch(urlComBuster, opcoes);

        if (!resposta.ok) {
            throw new Error(`Erro HTTP ${resposta.status}`);
        }

        return await resposta.json();
    } catch (erro) {
        // Fallback automático inteligente: se o localhost:8000 estiver fechado, busca direto do Render
        if ((url.includes("127.0.0.1:8000") || url.includes("localhost:8000")) && prodApiBase) {
            const fallbackUrl = urlComBuster.replace(/https?:\/\/(127\.0\.0\.1|localhost):8000/, prodApiBase.replace(/\/+$/, ""));
            console.warn(`[ATMOS] Backend local indisponível. Alternando automaticamente para o Render: ${fallbackUrl}`);
            try {
                const respostaFallback = await fetch(fallbackUrl, opcoes);
                if (respostaFallback.ok) {
                    backendBase = prodApiBase;
                    API_URL = `${backendBase.replace(/\/+$/, "")}/api`;
                    return await respostaFallback.json();
                }
            } catch (errFallback) {
                console.error("[ATMOS] Fallback para Render também falhou:", errFallback);
            }
        }
        throw erro;
    }
}

/*inicialização do mapa*/

function inicializarMapa() {
    const elemento = pegarElemento("mapaEstacao");

    if (!elemento) {
        console.warn("Elemento #mapaEstacao não encontrado.");
        return;
    }

    if (typeof L === "undefined") {
        console.error("Leaflet não foi carregado. Verifique o <script> do Leaflet no HTML.");
        return;
    }

    if (mapa) {
        return;
    }

    /*
     * Coordenadas iniciais.
     *
     * São usadas somente enquanto a API ainda não
     * forneceu a localização real da estação.
     */

    const coordenadasIniciais = [-23.5505, -46.6333];

    mapa = L.map(elemento).setView(
        coordenadasIniciais,
        13
    );

    L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            attribution: "&copy; OpenStreetMap contributors",
            maxZoom: 19
        }
    ).addTo(mapa);
}

function removerMarcadorEstacao() {
    if (mapa && marcadorEstacao) {
        mapa.removeLayer(marcadorEstacao);
        marcadorEstacao = null;
    }
}

function atualizarMapa(latitude, longitude, rotuloPopup = null) {
    if (!mapa) {
        return;
    }

    latitude = Number(latitude);
    longitude = Number(longitude);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return;
    }

    const coordenadas = [latitude, longitude];

    /* Cria o marcador apenas uma vez e muda a posição de acordo com as coordenadas */

    if (!marcadorEstacao) {
        marcadorEstacao = L.marker(coordenadas).addTo(mapa);
    } else {
        marcadorEstacao.setLatLng(coordenadas);
    }

    atualizarPopupMapa(rotuloPopup, latitude, longitude);

    /*centraliza mapa*/

    mapa.setView(
        coordenadas,
        15
    );
}

function atualizarPopupMapa(rotuloCustom = null, latCustom = null, lonCustom = null) {
    if (!marcadorEstacao) {
        return;
    }

    const temperatura = dadosAtuais ? numero(dadosAtuais.temperatura) : "--";
    const umidade = dadosAtuais ? numero(dadosAtuais.umidade) : "--";
    const pressao = dadosAtuais ? numero(dadosAtuais.pressao) : "--";

    const local = escaparHTML(
        rotuloCustom ||
        (dadosAtuais && (dadosAtuais.localizacao || dadosAtuais.local)) ||
        "Localização vinculada"
    );

    const latExibida = Number.isFinite(Number(latCustom))
        ? Number(latCustom).toFixed(5)
        : (dadosAtuais && Number.isFinite(Number(dadosAtuais.latitude)) ? Number(dadosAtuais.latitude).toFixed(5) : "--");
    const lonExibida = Number.isFinite(Number(lonCustom))
        ? Number(lonCustom).toFixed(5)
        : (dadosAtuais && Number.isFinite(Number(dadosAtuais.longitude)) ? Number(dadosAtuais.longitude).toFixed(5) : "--");

    marcadorEstacao.bindPopup(`
        <div>
            <strong>ATMOS — ${local}</strong>
            <br>
            <small>${latExibida}, ${lonExibida}</small>
            <hr>
            <div>${temperatura} °C</div>
            <div>${umidade} %</div>
            <div>${pressao} hPa</div>
        </div>
    `);
}

/*tema*/

function atualizarTema() {
    const escuro = document.body.classList.contains("tema-escuro");
    const icone = pegarElemento("iconeTema");

    if (icone) {
        const imagem = icone.querySelector("img");

        if (imagem) {
            if (escuro) {
                imagem.src = "img/sol.png";
            } else {
                imagem.src = "img/lua.png";
            }

            imagem.alt = "";
        }
    }

    if (escuro) {
        texto("textoTema", "Tema claro");
    } else {
        texto("textoTema", "Tema escuro");
    }

    const botao = pegarElemento("botaoTema");

    if (botao) {
        if (escuro) {
            botao.setAttribute("aria-label", "Ativar tema claro");
        } else {
            botao.setAttribute("aria-label", "Ativar tema escuro");
        }

        botao.setAttribute("aria-pressed", String(escuro));
    }

    atualizarCoresGraficos();
}

function alternarTema() {
    document.body.classList.toggle("tema-escuro");
    atualizarTema();
}

const botaoTema = pegarElemento("botaoTema");

if (botaoTema) {
    botaoTema.addEventListener("click", alternarTema);
}

/*status da estação*/

function atualizarStatusEstacao(online = true) {
    const status = pegarElemento("statusEstacao");

    if (!status) {
        return;
    }

    if (online) {
        status.textContent = "Online";
    } else {
        status.textContent = "Offline";
    }

    status.classList.toggle("offline", !online);
    status.classList.toggle("online", online);
}

function atualizarStatusSensor(id, conectado) {
    const elemento = pegarElemento(id);

    if (!elemento) {
        return;
    }

    if (!elemento.dataset.textoBase) {
        elemento.dataset.textoBase = elemento.textContent
            .replace(/ conectado| desconectado/g, "")
            .trim();
    }

    if (conectado) {
        elemento.textContent =
            elemento.dataset.textoBase + " conectado";
    } else {
        elemento.textContent =
            elemento.dataset.textoBase + " desconectado";
    }

    elemento.classList.toggle("offline", !conectado);
    elemento.classList.toggle("online", conectado);
}

/*dados atuais*/

function atualizarDadosAtuais(dadosBrutos) {
    dadosAtuaisBrutos = dadosBrutos;
    const dados = enriquecerLeituraComLocalizacao(dadosBrutos, true);
    dadosAtuais = dados;

    const valorGas = normalizarQualidadeAr(
        dados.qualidadeAr !== undefined ? dados.qualidadeAr : dados.qualidade_ar
    );
    dados.qualidadeAr = valorGas;
    dados.qualidade_ar = valorGas;

    // 1. Destaque principal
    texto("temperaturaDestaque", `${numero(dados.temperatura)} °C`);

    // 2. Cards de métricas
    texto("temperatura", numero(dados.temperatura));
    texto("umidade", numero(dados.umidade));
    texto("pressao", numero(dados.pressao));
    texto("luminosidade", numero(dados.luminosidade));
    texto("qualidadeAr", numero(valorGas));

    texto("temperaturaInfo", "Temperatura atual da estação");
    texto("umidadeInfo", "Umidade relativa atual");
    texto("pressaoInfo", "Pressão atmosférica atual");
    texto("luminosidadeInfo", "Luminosidade atual");
    texto("qualidadeArInfo", "Qualidade do ar atual");

    texto(
        "graficoTemperaturaAtual",
        `${numero(dados.temperatura)}°C`
    );

    texto(
        "graficoUmidadeAtual",
        `${numero(dados.umidade)}%`
    );

    texto(
        "graficoPressaoAtual",
        `${numero(dados.pressao)} hPa`
    );

    texto(
        "graficoLuminosidadeAtual",
        `${numero(dados.luminosidade)} lux`
    );

    texto(
        "graficoQualidadeArAtual",
        `${numero(valorGas)}`
    );

    atualizarGauge("gaugeTemperatura", dados.temperatura);
    atualizarGauge("gaugeUmidade", dados.umidade);
    atualizarGauge("gaugeQualidadeAr", valorGas);

    atualizarLocalizacao(dados);
    atualizarCondicoesIdeais(dados);
    atualizarSensores(dados);
    atualizarPopupMapa();

    const data =
        dados.data_hora ||
        dados.data ||
        dados.timestamp ||
        dados.created_at;

    texto("ultimaAtualizacao", formatarDataHora(data));
    texto("atualizacaoCondicoes", formatarHora(data));
}

function atualizarGauge(id, valor) {
    const elemento = pegarElemento(id);
    const numeroValor = Number(valor);

    if (!elemento || !Number.isFinite(numeroValor)) {
        return;
    }

    elemento.setAttribute("aria-valuenow", numeroValor);
}

/*localização*/

function chaveUnicaLeitura(leitura) {
    if (!leitura) return "";
    if (leitura.id_leitura !== undefined && leitura.id_leitura !== null) {
        return `id:${leitura.id_leitura}`;
    }
    return `ts:${leitura.data_hora || leitura.data || leitura.timestamp || leitura.created_at || ""}`;
}

function obterMapaLeiturasLocal() {
    try {
        const bruto = localStorage.getItem(STORAGE_MAPA_LEITURAS);
        const obj = bruto ? JSON.parse(bruto) : {};
        return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch {
        return {};
    }
}

function salvarMapaLeiturasLocal(mapaObj) {
    try {
        localStorage.setItem(STORAGE_MAPA_LEITURAS, JSON.stringify(mapaObj));
    } catch {
        // Ignora erro de quota
    }
}

function enriquecerLeituraComLocalizacao(leitura, ehLeituraRecente = false) {
    if (!leitura) {
        return leitura;
    }

    // 1. Se o backend PostgreSQL já trouxe a localização atrelada na linha da leitura, usa diretamente
    const temCoordenadasBackend =
        Boolean(leitura.localizacao) &&
        leitura.latitude !== null &&
        leitura.latitude !== undefined &&
        leitura.longitude !== null &&
        leitura.longitude !== undefined &&
        Number.isFinite(Number(leitura.latitude)) &&
        Number.isFinite(Number(leitura.longitude));

    if (temCoordenadasBackend) {
        return {
            ...leitura,
            latitude: Number(leitura.latitude),
            longitude: Number(leitura.longitude),
            localizacao_vinculada: true
        };
    }

    // 2. Modo fallback local (caso a API remota ainda não tenha publicado as rotas /localizacoes):
    // atrela novas leituras observadas à localização que estiver definida no site no momento da chegada
    if (rotaLocalizacoesIndisponivel) {
        const chave = chaveUnicaLeitura(leitura);
        if (chave) {
            const mapaLocal = obterMapaLeiturasLocal();
            if (!(chave in mapaLocal)) {
                if (inicializacaoHistoricoLocalConcluida && ehLeituraRecente && localizacaoAtivaSite) {
                    mapaLocal[chave] = localizacaoAtivaSite.id;
                } else {
                    mapaLocal[chave] = null;
                }
                salvarMapaLeiturasLocal(mapaLocal);
            }

            const locIdAtrelada = mapaLocal[chave];
            if (locIdAtrelada !== null && locIdAtrelada !== undefined) {
                const locEncontrada = localizacoesCadastradas.find(l => String(l.id) === String(locIdAtrelada));
                if (locEncontrada) {
                    return {
                        ...leitura,
                        localizacao_id: locEncontrada.id,
                        localizacao: locEncontrada.nome,
                        latitude: Number(locEncontrada.latitude),
                        longitude: Number(locEncontrada.longitude),
                        localizacao_vinculada: true
                    };
                }
            }
        }
    }

    return {
        ...leitura,
        localizacao_id: leitura.localizacao_id ?? null,
        localizacao: null,
        latitude: null,
        longitude: null,
        localizacao_vinculada: false
    };
}

function atualizarLocalizacao(dados) {
    // Prioridade visual do destaque e do mapa:
    // 1) filtro específico selecionado, 2) localização ativa definida no site, 3) localização da última leitura
    let alvo = null;

    if (filtroLocalizacaoSelecionado !== "todas") {
        alvo = localizacoesCadastradas.find(l => String(l.id) === String(filtroLocalizacaoSelecionado)) || null;
    } else if (localizacaoAtivaSite) {
        alvo = localizacaoAtivaSite;
    } else if (
        dados &&
        dados.localizacao &&
        Number.isFinite(Number(dados.latitude)) &&
        Number.isFinite(Number(dados.longitude))
    ) {
        alvo = {
            nome: dados.localizacao,
            latitude: Number(dados.latitude),
            longitude: Number(dados.longitude)
        };
    }

    if (alvo && Number.isFinite(Number(alvo.latitude)) && Number.isFinite(Number(alvo.longitude))) {
        const lat = Number(alvo.latitude);
        const lon = Number(alvo.longitude);

        texto("localizacaoEstacao", alvo.nome);
        texto("localizacaoMapa", alvo.nome);
        texto("coordenadasEstacao", `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
        texto("latitudeEstacao", lat.toFixed(5));
        texto("longitudeEstacao", lon.toFixed(5));

        atualizarMapa(lat, lon, alvo.nome);
    } else {
        texto("localizacaoEstacao", "Nenhuma localização definida");
        texto("coordenadasEstacao", "Defina uma localização para atrelar as leituras");
        texto("localizacaoMapa", "Nenhuma localização definida no site");
        texto("latitudeEstacao", "--");
        texto("longitudeEstacao", "--");
        removerMarcadorEstacao();
    }
}

/*condições ideais*/

function atualizarCondicoesIdeais(dados) {
    const temperatura = Number(dados.temperatura);
    const umidade = Number(dados.umidade);

    let titulo = "Condições favoráveis";
    let mensagem =
        "As condições atuais estão dentro de uma faixa confortável.";

    if (temperatura >= 35 && umidade < 30) {
        titulo = "Calor e baixa umidade";
        mensagem =
            "Temperatura elevada combinada com baixa umidade.";
    } else if (temperatura >= 35) {
        titulo = "Temperatura elevada";
        mensagem =
            "A temperatura está acima da faixa considerada ideal.";
    } else if (umidade < 30) {
        titulo = "Baixa umidade";
        mensagem =
            "A umidade está abaixo da faixa considerada ideal.";
    } else if (temperatura < 15) {
        titulo = "Temperatura baixa";
        mensagem =
            "A temperatura está abaixo da faixa considerada ideal.";
    }

    texto("condicaoIdealTitulo", titulo);
    texto("condicaoIdealMensagem", mensagem);
}

/*sensores*/

function atualizarSensores(dados) {
    const tempValida = Number.isFinite(Number(dados.temperatura)) && Number.isFinite(Number(dados.umidade));
    const pressaoValida = Number.isFinite(Number(dados.pressao)) && Number(dados.pressao) !== 1013.25;
    const ldrValido = Number.isFinite(Number(dados.luminosidade));
    const gasValido = Number.isFinite(Number(dados.qualidadeAr !== undefined ? dados.qualidadeAr : dados.qualidade_ar));

    atualizarStatusSensor("statusDHT22", tempValida);
    atualizarStatusSensor("statusBMP280", pressaoValida);
    atualizarStatusSensor("statusLDR", ldrValido);
    atualizarStatusSensor("statusGases", gasValido);
}

/*alertas*/

function criarAlerta(id, titulo, mensagem, tipo = "Atenção") {
    alertas.push({
        id: id,
        titulo: titulo,
        mensagem: mensagem,
        tipo: tipo,
        hora: new Date()
    });
}

function verificarAlertas() {
    alertas = [];

    if (!dadosAtuais) {
        return;
    }

    const temperatura = Number(dadosAtuais.temperatura);
    const umidade = Number(dadosAtuais.umidade);
    const pressao = Number(dadosAtuais.pressao);
    const qualidadeAr = normalizarQualidadeAr(
        dadosAtuais.qualidadeAr !== undefined ? dadosAtuais.qualidadeAr : dadosAtuais.qualidade_ar
    );

    /*qualidade do ar*/

    if (
        Number.isFinite(qualidadeAr) &&
        qualidadeAr > REGRAS_ALERTAS.qualidadeAr.limite
    ) {
        criarAlerta(
            "ar",
            "Qualidade do ar",
            "A qualidade do ar está acima do limite definido.",
            "Atenção"
        );
    }

    /*calor seco*/

    if (
        temperatura >= REGRAS_ALERTAS.calorSeco.temperatura &&
        umidade < REGRAS_ALERTAS.calorSeco.umidade
    ) {
        criarAlerta(
            "calorSeco",
            "Calor seco",
            "Temperatura elevada combinada com baixa umidade.",
            "Alerta"
        );
    }

    /*queda de pressão*/

    if (historico.length >= 2) {
        const anterior =
            Number(historico[historico.length - 2]?.pressao);

        if (
            Number.isFinite(anterior) &&
            Number.isFinite(pressao) &&
            anterior - pressao >= REGRAS_ALERTAS.quedaPressao.limite
        ) {
            criarAlerta(
                "pressao",
                "Queda de pressão",
                "Foi identificada uma queda significativa na pressão atmosférica.",
                "Atenção"
            );
        }
    }

    /*onda de calor*/

    const ultimasTemperaturas = historico
        .slice(-REGRAS_ALERTAS.ondaCalor.leituras)
        .map(item => Number(item.temperatura))
        .filter(Number.isFinite);

    if (
        ultimasTemperaturas.length >=
        REGRAS_ALERTAS.ondaCalor.leituras &&
        ultimasTemperaturas.every(
            valor =>
                valor >= REGRAS_ALERTAS.ondaCalor.temperatura
        )
    ) {
        criarAlerta(
            "ondaCalor",
            "Onda de calor",
            "As últimas leituras apresentam temperaturas elevadas.",
            "Alerta"
        );
    }

    atualizarAlertas();
}

function atualizarAlertas() {
    const quantidade = alertas.length;

    texto("quantidadeAlertas", quantidade);

    const primeiro = alertas[0];

    if (primeiro) {
        mostrar("bannerAlertas", true);
        texto("tituloBannerAlerta", primeiro.titulo);
        texto("mensagemBannerAlerta", primeiro.mensagem);
        texto("tipoBannerAlerta", primeiro.tipo);
    } else {
        mostrar("bannerAlertas", false);
    }

    const ids = [
        "pressao",
        "ar",
        "calorSeco",
        "ondaCalor"
    ];

    ids.forEach(id => {
        const alerta = alertas.find(
            item => item.id === id
        );

        const nome =
            id.charAt(0).toUpperCase() + id.slice(1);

        mostrar(`alerta${nome}`, !!alerta);

        if (!alerta) {
            return;
        }

        texto(
            `tituloAlerta${nome}`,
            alerta.titulo
        );

        texto(
            `mensagemAlerta${nome}`,
            alerta.mensagem
        );

        texto(
            `horaAlerta${nome}`,
            formatarHora(alerta.hora)
        );
    });
}

/*resumo do período*/

function obterHistoricoVisivel() {
    if (filtroLocalizacaoSelecionado === "todas") {
        return historico;
    }
    if (filtroLocalizacaoSelecionado === "sem_local") {
        return historico.filter(item => !item.localizacao);
    }
    return historico.filter(item => String(item.localizacao_id) === String(filtroLocalizacaoSelecionado));
}

function atualizarResumoPeriodo() {
    const base = obterHistoricoVisivel();
    const locFiltro = localizacoesCadastradas.find(l => String(l.id) === String(filtroLocalizacaoSelecionado));
    texto(
        "periodoAtual",
        filtroLocalizacaoSelecionado === "todas"
            ? "Hoje"
            : (locFiltro ? locFiltro.nome : "Sem local")
    );

    if (!base.length) {
        texto("temperaturaMaxima", "--");
        texto("temperaturaMinima", "--");
        texto("umidadeMedia", "--");
        texto("pressaoMedia", "--");
        texto("luminosidadeMedia", "--");
        return;
    }

    const temperaturas = base
        .map(item => Number(item.temperatura))
        .filter(Number.isFinite);

    const umidades = base
        .map(item => Number(item.umidade))
        .filter(Number.isFinite);

    const pressoes = base
        .map(item => Number(item.pressao))
        .filter(Number.isFinite);

    const luminosidades = base
        .map(item => Number(item.luminosidade))
        .filter(Number.isFinite);

    if (temperaturas.length) {
        texto(
            "temperaturaMaxima",
            `${Math.max(...temperaturas).toFixed(1)} °C`
        );

        texto(
            "temperaturaMinima",
            `${Math.min(...temperaturas).toFixed(1)} °C`
        );
    }

    if (umidades.length) {
        const media =
            umidades.reduce((a, b) => a + b, 0) /
            umidades.length;

        texto(
            "umidadeMedia",
            `${media.toFixed(1)} %`
        );
    }

    if (pressoes.length) {
        const media =
            pressoes.reduce((a, b) => a + b, 0) /
            pressoes.length;

        texto(
            "pressaoMedia",
            `${media.toFixed(1)} hPa`
        );
    }

    if (luminosidades.length) {
        const media =
            luminosidades.reduce((a, b) => a + b, 0) /
            luminosidades.length;

        texto(
            "luminosidadeMedia",
            `${media.toFixed(1)} lux`
        );
    }
}

/*gráficos*/

function criarGrafico(chave, id, tipo, label, labels, valores) {
    const canvas = pegarElemento(id);

    if (!canvas) {
        return;
    }

    // Oculta o texto de fallback caso o gráfico seja renderizado
    const container = canvas.parentElement;
    if (container) {
        const fallback = container.querySelector(".grafico_fallback");
        if (fallback) {
            fallback.style.display = "none";
        }
    }

    const ctx = canvas.getContext("2d");

    if (graficos[chave]) {
        graficos[chave].data.labels = labels;
        graficos[chave].data.datasets[0].data = valores;
        graficos[chave].data.datasets[0].pointRadius = 0;
        graficos[chave].update();
        return;
    }

    graficos[chave] = new Chart(ctx, {
        type: tipo,

        data: {
            labels: labels,

            datasets: [{
                label: label,
                data: valores,
                borderWidth: 2,
                tension: 0.35,
                fill: tipo === "line",
                pointRadius: 0,
                pointHoverRadius: 5,
                pointHitRadius: 10
            }]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            elements: {
                point: {
                    radius: 0,
                    hoverRadius: 5,
                    hitRadius: 10
                }
            },

            plugins: {
                legend: {
                    display: false
                }
            },

            scales: {
                x: {
                    ticks: {
                        color: getCorTexto()
                    },

                    grid: {
                        color: getCorGrade()
                    }
                },

                y: {
                    ticks: {
                        color: getCorTexto()
                    },

                    grid: {
                        color: getCorGrade()
                    }
                }
            }
        }
    });

    atualizarCoresGrafico(graficos[chave]);
}

function atualizarGraficos() {
    const base = obterHistoricoVisivel();
    if (!base.length) {
        return;
    }

    const labels = base.map(item => {
        const data =
            item.data ||
            item.timestamp ||
            item.created_at;

        return formatarHora(data);
    });

    criarGrafico(
        "temperatura",
        "graficoTemperatura",
        "line",
        "Temperatura",
        labels,
        base.map(item => Number(item.temperatura))
    );

    criarGrafico(
        "umidade",
        "graficoUmidade",
        "line",
        "Umidade",
        labels,
        base.map(item => Number(item.umidade))
    );

    criarGrafico(
        "pressao",
        "graficoPressao",
        "line",
        "Pressão",
        labels,
        base.map(item => Number(item.pressao))
    );
}

function getCorTexto() {
    const estilo = getComputedStyle(document.body);

    return estilo.getPropertyValue(
        "--cor-texto-secundario"
    ).trim() || "#64748b";
}

function getCorGrade() {
    const estilo = getComputedStyle(document.body);

    return estilo.getPropertyValue(
        "--cor-borda"
    ).trim() || "#e2e8f0";
}

function getCorGrafico() {
    const estilo = getComputedStyle(document.body);

    return estilo.getPropertyValue(
        "--cor-grafico"
    ).trim() || "#2563eb";
}

function getCorGraficoFundo() {
    const estilo = getComputedStyle(document.body);

    return estilo.getPropertyValue(
        "--cor-grafico-fundo"
    ).trim() || "rgba(37, 99, 235, 0.15)";
}

function atualizarCoresGrafico(grafico) {
    if (!grafico) {
        return;
    }

    const cor = getCorGrafico();
    const fundo = getCorGraficoFundo();
    const dataset = grafico.data.datasets[0];

    dataset.borderColor = cor;
    dataset.backgroundColor = fundo;
    dataset.pointBackgroundColor = cor;
    dataset.pointRadius = 0;
    dataset.pointHoverRadius = 5;

    grafico.options.scales.x.ticks.color = getCorTexto();
    grafico.options.scales.y.ticks.color = getCorTexto();

    grafico.options.scales.x.grid.color = getCorGrade();
    grafico.options.scales.y.grid.color = getCorGrade();

    grafico.update("none");
}

function atualizarCoresGraficos() {
    Object.values(graficos).forEach(
        atualizarCoresGrafico
    );
}

/*acessibilidade*/

function gerarResumoAcessibilidade() {
    if (!dadosAtuais) {
        return;
    }

    const temperatura = numero(dadosAtuais.temperatura);
    const umidade = numero(dadosAtuais.umidade);
    const pressao = numero(dadosAtuais.pressao);
    const qualidadeAr = numero(dadosAtuais.qualidadeAr);

    const resumo =
        `Temperatura ${temperatura} graus Celsius. ` +
        `Umidade ${umidade} por cento. ` +
        `Pressão ${pressao} hectopascais. ` +
        `Qualidade do ar ${qualidadeAr}. ` +
        `Existem ${alertas.length} alertas ativos.`;

    texto("resumoAcessibilidade", resumo);
}

function ouvirDados() {
    const elemento = pegarElemento("resumoAcessibilidade");

    if (!elemento) {
        return;
    }

    const resumo = elemento.textContent;

    if (!resumo || !("speechSynthesis" in window)) {
        return;
    }

    window.speechSynthesis.cancel();

    const fala = new SpeechSynthesisUtterance(resumo);

    fala.lang = "pt-BR";

    window.speechSynthesis.speak(fala);
}

const botaoOuvir = pegarElemento("ouvirDados");

if (botaoOuvir) {
    botaoOuvir.addEventListener("click", ouvirDados);
}

/*histórico*/

async function buscarHistorico() {
    try {
        const resposta = await buscarJSON(
            `${API_URL}/historico`
        );

        if (Array.isArray(resposta)) {
            historicoBruto = resposta;
        } else {
            historicoBruto =
                resposta.historico ||
                resposta.dados ||
                resposta.leituras ||
                [];
        }

        const ehPrimeiraCarga = !inicializacaoHistoricoLocalConcluida;
        historico = historicoBruto.map((item, idx) =>
            enriquecerLeituraComLocalizacao(item, !ehPrimeiraCarga && idx === historicoBruto.length - 1)
        );
        inicializacaoHistoricoLocalConcluida = true;

        atualizarOpcoesFiltroLocalizacao();
        atualizarResumoPeriodo();
        atualizarGraficos();
        verificarAlertas();
        gerarResumoAcessibilidade();
        atualizarTabelaHistorico();
        renderizarListaLocalizacoes();

    } catch (erro) {
        console.error(
            "Erro ao buscar histórico:",
            erro
        );
    }
}

function atualizarTabelaHistorico() {
    const tbody = pegarElemento("ultimasLeituras");
    if (!tbody) {
        return;
    }

    const base = obterHistoricoVisivel();
    if (!base.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6">Nenhuma leitura registrada para o filtro selecionado.</td>
            </tr>
        `;
        return;
    }

    const limiteLinhas = filtroLocalizacaoSelecionado === "todas" ? 15 : 50;
    const ultimas = base.slice(-limiteLinhas).reverse();
    tbody.innerHTML = ultimas.map(item => {
        const data = item.data_hora || item.data || item.timestamp || item.created_at;
        const valorGas = normalizarQualidadeAr(
            item.qualidadeAr !== undefined ? item.qualidadeAr : item.qualidade_ar
        );
        const temLocal =
            Boolean(item.localizacao) &&
            Number.isFinite(Number(item.latitude)) &&
            Number.isFinite(Number(item.longitude));

        const celulaLocalizacao = temLocal
            ? `<div class="celula_local_tabela">
                    <strong>📍 ${escaparHTML(item.localizacao)}</strong>
                    <small>${Number(item.latitude).toFixed(5)}, ${Number(item.longitude).toFixed(5)}</small>
               </div>`
            : `<span class="sem_local_tabela">Sem localização</span>`;

        return `
            <tr>
                <td>${formatarDataHora(data)}</td>
                <td>${celulaLocalizacao}</td>
                <td><strong>${numero(item.temperatura)} °C</strong></td>
                <td>${numero(item.umidade)} %</td>
                <td>${numero(item.pressao)} hPa</td>
                <td>${numero(valorGas)}</td>
            </tr>
        `;
    }).join("");
}

/*seleção entre as localizações predefinidas do projeto*/

function exibirFeedback(id, mensagem, tipo = "sucesso") {
    const el = pegarElemento(id);
    if (!el) {
        return;
    }
    el.textContent = mensagem;
    el.className = `feedback_form feedback_selecao_local ${tipo}`;
}

function contarLeiturasDaLocalizacao(locId) {
    if (!historico.length) {
        return 0;
    }
    return historico.filter(item => String(item.localizacao_id) === String(locId)).length;
}

function mesclarMetadadosPredefinidos(listaRemota) {
    return LOCALIZACOES_PREDEFINIDAS.map(fixa => {
        const remota = Array.isArray(listaRemota)
            ? listaRemota.find(r => Number(r.id) === fixa.id)
            : null;
        return {
            ...fixa,
            ativa: remota ? Boolean(remota.ativa) : false,
            total_leituras: remota ? Number(remota.total_leituras || 0) : 0
        };
    });
}

function atualizarSeletorTopo() {
    const seletorTopo = pegarElemento("seletorTopoLocalizacao");
    if (!seletorTopo) {
        return;
    }

    seletorTopo.innerHTML = localizacoesCadastradas.map(loc =>
        `<option value="${escaparHTML(loc.id)}">${escaparHTML(loc.nome)}</option>`
    ).join("");

    if (localizacaoAtivaSite) {
        seletorTopo.value = String(localizacaoAtivaSite.id);
    }
}

function atualizarOpcoesFiltroLocalizacao() {
    const selectFiltro = pegarElemento("filtroLocalizacaoHistorico");
    if (!selectFiltro) {
        return;
    }

    const valorAnterior = filtroLocalizacaoSelecionado;
    const opcoes = [
        `<option value="todas">Todas as localizações</option>`,
        ...localizacoesCadastradas.map(loc =>
            `<option value="${escaparHTML(loc.id)}">${escaparHTML(loc.nome)}</option>`
        )
    ];

    if (historico.some(item => !item.localizacao)) {
        opcoes.push(`<option value="sem_local">Leituras anteriores sem local</option>`);
    }

    selectFiltro.innerHTML = opcoes.join("");

    const aindaValido =
        valorAnterior === "todas" ||
        (valorAnterior === "sem_local" && historico.some(i => !i.localizacao)) ||
        localizacoesCadastradas.some(l => String(l.id) === String(valorAnterior));

    if (aindaValido) {
        selectFiltro.value = String(valorAnterior);
    } else {
        filtroLocalizacaoSelecionado = "todas";
        selectFiltro.value = "todas";
    }
}

function renderizarListaLocalizacoes() {
    const container = pegarElemento("listaLocalizacoes");
    if (!container) {
        return;
    }

    container.innerHTML = localizacoesCadastradas.map(loc => {
        const lat = Number(loc.latitude).toFixed(5);
        const lon = Number(loc.longitude).toFixed(5);
        const qtdNoHistorico = contarLeiturasDaLocalizacao(loc.id);
        const total = Math.max(Number(loc.total_leituras || 0), qtdNoHistorico);
        const textoQtd = total === 1 ? "1 leitura atrelada" : `${total} leituras atreladas`;
        const ehAtiva = Boolean(loc.ativa) || (localizacaoAtivaSite && Number(localizacaoAtivaSite.id) === Number(loc.id));

        return `
            <div class="localizacao_painel card_selecao_local ${ehAtiva ? "selecionada" : ""}" data-card-local-id="${escaparHTML(loc.id)}">
                <div>
                    <div class="card_selecao_cabecalho">
                        <div class="card_selecao_titulo">
                            <span class="ponto_ativa ${ehAtiva ? "" : "off"}" aria-hidden="true"></span>
                            <h3>${escaparHTML(loc.nome)}</h3>
                        </div>
                        ${ehAtiva ? `<span class="badge_local_ativa">Selecionada no site</span>` : ""}
                    </div>

                    <p class="card_selecao_coords" style="margin-top: 8px;">
                        Latitude: <strong>${lat}</strong> • Longitude: <strong>${lon}</strong>
                        ${loc.referencia_dms ? `<br><small>${escaparHTML(loc.referencia_dms)}</small>` : ""}
                    </p>
                </div>

                <div class="card_selecao_rodape">
                    <span class="card_selecao_contagem">${textoQtd}</span>
                    <div class="item_registro_acoes">
                        ${ehAtiva ? "" : `
                            <button type="button" class="botao_primario_atmos" style="padding: 7px 12px; font-size: 11px;" data-acao="ativar-local" data-id="${escaparHTML(loc.id)}">
                                Selecionar localização
                            </button>
                        `}
                        <button type="button" class="btn_acao_mini" data-acao="mapa-local" data-id="${escaparHTML(loc.id)}">
                            Ver no mapa
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

function sincronizarEstadoLocalizacoesUI() {
    localizacaoAtivaSite =
        localizacoesCadastradas.find(l => Boolean(l.ativa)) ||
        localizacoesCadastradas[0];

    localizacoesCadastradas = localizacoesCadastradas.map(loc => ({
        ...loc,
        ativa: Number(loc.id) === Number(localizacaoAtivaSite.id)
    }));

    atualizarSeletorTopo();
    atualizarLocalizacao(dadosAtuais);
    renderizarListaLocalizacoes();
    atualizarOpcoesFiltroLocalizacao();
}

async function carregarLocalizacoes() {
    if (!rotaLocalizacoesIndisponivel) {
        try {
            const locaisRemotos = await buscarJSON(`${API_URL}/localizacoes`);
            if (Array.isArray(locaisRemotos) && locaisRemotos.length) {
                localizacoesCadastradas = mesclarMetadadosPredefinidos(locaisRemotos);
                if (!localizacoesCadastradas.some(l => l.ativa)) {
                    localizacoesCadastradas[0].ativa = true;
                }
                sincronizarEstadoLocalizacoesUI();
                return;
            }
        } catch (erro) {
            rotaLocalizacoesIndisponivel = true;
            console.info("[ATMOS] Utilizando localizações predefinidas localmente até publicação da API:", erro.message);
        }
    }

    let idSalvo = 1;
    try {
        const valor = Number(localStorage.getItem(STORAGE_LOCAL_ATIVA_ID));
        if (valor === 1 || valor === 2) {
            idSalvo = valor;
        }
    } catch {
        // Ignora erro
    }

    localizacoesCadastradas = LOCALIZACOES_PREDEFINIDAS.map(loc => ({
        ...loc,
        ativa: loc.id === idSalvo,
        total_leituras: 0
    }));
    sincronizarEstadoLocalizacoesUI();
}

async function definirLocalizacaoAtivaPorId(idEscolhido) {
    const localObj = localizacoesCadastradas.find(l => Number(l.id) === Number(idEscolhido));
    if (!localObj) {
        return;
    }

    if (!rotaLocalizacoesIndisponivel) {
        try {
            await enviarJSON(`${API_URL}/localizacoes/ativa`, "PUT", {
                localizacao_id: Number(localObj.id)
            });
            await carregarLocalizacoes();
            exibirFeedback(
                "feedbackLocalAtiva",
                `Localização definida: "${localObj.nome}". As novas leituras serão atreladas a ela.`,
                "sucesso"
            );
            return;
        } catch (erro) {
            rotaLocalizacoesIndisponivel = true;
        }
    }

    localizacoesCadastradas = localizacoesCadastradas.map(loc => ({
        ...loc,
        ativa: Number(loc.id) === Number(localObj.id)
    }));
    try {
        localStorage.setItem(STORAGE_LOCAL_ATIVA_ID, String(localObj.id));
    } catch {
        // Ignora erro
    }
    sincronizarEstadoLocalizacoesUI();
    exibirFeedback(
        "feedbackLocalAtiva",
        `Localização definida: "${localObj.nome}". As novas leituras serão atreladas a ela.`,
        "sucesso"
    );
}

function inicializarGestaoLocalizacoes() {
    const seletorTopo = pegarElemento("seletorTopoLocalizacao");
    if (seletorTopo) {
        seletorTopo.addEventListener("change", () =>
            definirLocalizacaoAtivaPorId(seletorTopo.value)
        );
    }

    const listaLocais = pegarElemento("listaLocalizacoes");
    if (listaLocais) {
        listaLocais.addEventListener("click", evento => {
            const botao = evento.target.closest("button[data-acao]");
            if (botao) {
                const id = botao.getAttribute("data-id");
                const acao = botao.getAttribute("data-acao");

                if (acao === "ativar-local") {
                    definirLocalizacaoAtivaPorId(id);
                } else if (acao === "mapa-local") {
                    const loc = localizacoesCadastradas.find(l => Number(l.id) === Number(id));
                    if (loc) {
                        atualizarMapa(loc.latitude, loc.longitude, loc.nome);
                        texto("localizacaoMapa", loc.nome);
                        texto("latitudeEstacao", Number(loc.latitude).toFixed(5));
                        texto("longitudeEstacao", Number(loc.longitude).toFixed(5));
                        pegarElemento("mapaEstacao")?.scrollIntoView({ behavior: "smooth", block: "center" });
                        if (marcadorEstacao) {
                            marcadorEstacao.openPopup();
                        }
                    }
                }
                return;
            }

            const card = evento.target.closest("[data-card-local-id]");
            if (card) {
                const idCard = card.getAttribute("data-card-local-id");
                if (idCard && (!localizacaoAtivaSite || String(localizacaoAtivaSite.id) !== String(idCard))) {
                    definirLocalizacaoAtivaPorId(idCard);
                }
            }
        });
    }

    const selectFiltro = pegarElemento("filtroLocalizacaoHistorico");
    if (selectFiltro) {
        selectFiltro.addEventListener("change", () => {
            filtroLocalizacaoSelecionado = selectFiltro.value || "todas";
            atualizarLocalizacao(dadosAtuais);
            atualizarResumoPeriodo();
            atualizarGraficos();
            atualizarTabelaHistorico();
        });
    }

    sincronizarEstadoLocalizacoesUI();
}

/*dados atuais — API*/

async function buscarDadosAtuais() {
    try {
        const dados = await buscarJSON(
            `${API_URL}/dados`
        );

        atualizarStatusEstacao(true);
        atualizarDadosAtuais(dados);

    } catch (erro) {
        console.error(
            "Erro ao buscar dados atuais:",
            erro
        );

        atualizarStatusEstacao(false);
        texto(
            "ultimaAtualizacao",
            "Não foi possível atualizar"
        );
    }
}

/*atualização geral*/

async function atualizarTudo() {
    await carregarLocalizacoes();
    await buscarDadosAtuais();
    await buscarHistorico();
}

/*inicialização*/

function iniciar() {
    atualizarTema();

    /*
     * Primeiro cria o mapa e inicializa os formulários de localização.
     * Depois busca os dados da API.
     */

    inicializarMapa();
    inicializarGestaoLocalizacoes();
    atualizarTudo();

    setInterval(
        atualizarTudo,
        5000
    );
}

document.addEventListener(
    "DOMContentLoaded",
    iniciar
);