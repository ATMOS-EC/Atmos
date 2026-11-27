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

const STORAGE_LOCALIZACOES = "atmos_localizacoes_v2";
const STORAGE_LOCAL_ATIVA_ID = "atmos_local_ativa_id_v2";
const STORAGE_MAPA_LEITURAS = "atmos_leituras_local_map_v2";

let dadosAtuaisBrutos = null;
let dadosAtuais = null;
let historicoBruto = [];
let historico = [];
let alertas = [];
const graficos = {};

let localizacoesCadastradas = [];
let localizacaoAtivaSite = null;
let rotaLocalizacoesIndisponivel = false;
let capturaCliqueMapaAtiva = false;
let marcadorCaptura = null;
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

    mapa.on("click", aoClicarNoMapa);
}

function aoClicarNoMapa(evento) {
    if (!evento || !evento.latlng) {
        return;
    }

    const inputLat = pegarElemento("inputLatitude");
    const inputLon = pegarElemento("inputLongitude");
    if (!capturaCliqueMapaAtiva && (!inputLat || document.activeElement !== inputLat)) {
        // Permite captura explícita pelo botão sem atrapalhar navegação normal no mapa
        if (!capturaCliqueMapaAtiva) {
            return;
        }
    }

    const lat = Number(evento.latlng.lat.toFixed(6));
    const lon = Number(evento.latlng.lng.toFixed(6));

    if (inputLat) inputLat.value = lat;
    if (inputLon) inputLon.value = lon;

    if (!marcadorCaptura) {
        marcadorCaptura = L.circleMarker([lat, lon], {
            radius: 8,
            color: "#10b981",
            fillColor: "#10b981",
            fillOpacity: 0.7
        }).addTo(mapa);
    } else {
        marcadorCaptura.setLatLng([lat, lon]);
    }

    desativarCapturaMapa();
    exibirFeedback("feedbackLocalizacao", `Coordenadas capturadas no mapa: ${lat}, ${lon}`, "sucesso");

    const secao = pegarElemento("secaoLocalizacoes");
    if (secao) {
        secao.scrollIntoView({ behavior: "smooth", block: "center" });
    }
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

    const valorGas = dados.qualidadeAr !== undefined ? dados.qualidadeAr : dados.qualidade_ar;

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
    const qualidadeAr = Number(dadosAtuais.qualidadeAr);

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
        const valorGas = item.qualidadeAr !== undefined ? item.qualidadeAr : item.qualidade_ar;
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

/*gestão de localizações e localização ativa no site*/

function lerStorageSeguro(chave) {
    try {
        const bruto = localStorage.getItem(chave);
        const lista = bruto ? JSON.parse(bruto) : [];
        return Array.isArray(lista) ? lista : [];
    } catch {
        return [];
    }
}

function salvarStorageSeguro(chave, valor) {
    try {
        localStorage.setItem(chave, JSON.stringify(valor));
    } catch (erro) {
        console.warn("Não foi possível persistir no localStorage:", erro);
    }
}

function exibirFeedback(id, mensagem, tipo = "sucesso") {
    const el = pegarElemento(id);
    if (!el) {
        return;
    }
    el.textContent = mensagem;
    el.className = `feedback_form ${tipo}`;
}

function contarLeiturasDaLocalizacao(locId) {
    if (!historico.length) {
        return 0;
    }
    return historico.filter(item => String(item.localizacao_id) === String(locId)).length;
}

function atualizarCardLocalizacaoAtiva() {
    const card = pegarElemento("cardLocalizacaoAtiva");
    const ponto = pegarElemento("pontoLocalAtiva");

    if (localizacaoAtivaSite) {
        const lat = Number(localizacaoAtivaSite.latitude).toFixed(5);
        const lon = Number(localizacaoAtivaSite.longitude).toFixed(5);
        card?.classList.remove("inativa");
        ponto?.classList.remove("off");
        texto("nomeLocalAtiva", localizacaoAtivaSite.nome);
        texto(
            "coordLocalAtiva",
            `Lat: ${lat} | Lon: ${lon} — As novas leituras recebidas serão atreladas a esta localização.`
        );
    } else {
        card?.classList.add("inativa");
        ponto?.classList.add("off");
        texto("nomeLocalAtiva", "Nenhuma localização definida no site");
        texto(
            "coordLocalAtiva",
            "Cadastre ou selecione uma localização abaixo para atrelar as próximas leituras."
        );
    }

    atualizarLocalizacao(dadosAtuais);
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
        opcoes.push(`<option value="sem_local">Sem localização atrelada</option>`);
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

function renderizarSelectLocalizacaoAtiva(idPreferido = null) {
    const select = pegarElemento("selectLocalizacaoAtiva");
    if (!select) {
        return;
    }

    if (!localizacoesCadastradas.length) {
        select.innerHTML = `<option value="">Cadastre uma localização primeiro...</option>`;
        return;
    }

    select.innerHTML = localizacoesCadastradas.map(loc => {
        const lat = Number(loc.latitude).toFixed(5);
        const lon = Number(loc.longitude).toFixed(5);
        const sufixo = loc.ativa ? " (Definida no site)" : "";
        return `<option value="${escaparHTML(loc.id)}">${escaparHTML(loc.nome)} (${lat}, ${lon})${sufixo}</option>`;
    }).join("");

    const alvoId = idPreferido ?? (localizacaoAtivaSite ? localizacaoAtivaSite.id : localizacoesCadastradas[0].id);
    if (alvoId !== null && alvoId !== undefined) {
        select.value = String(alvoId);
    }
}

function renderizarListaLocalizacoes() {
    const container = pegarElemento("listaLocalizacoes");
    if (!container) {
        return;
    }

    if (!localizacoesCadastradas.length) {
        container.innerHTML = `<p class="lista_vazia_local">Nenhuma localização cadastrada ainda.</p>`;
        return;
    }

    container.innerHTML = localizacoesCadastradas.map(loc => {
        const lat = Number(loc.latitude).toFixed(5);
        const lon = Number(loc.longitude).toFixed(5);
        const qtdNoHistorico = contarLeiturasDaLocalizacao(loc.id);
        const total = Math.max(Number(loc.total_leituras || 0), qtdNoHistorico);
        const textoQtd = total === 1 ? "1 leitura" : `${total} leituras`;
        const ehAtiva = Boolean(loc.ativa) || (localizacaoAtivaSite && String(localizacaoAtivaSite.id) === String(loc.id));

        return `
            <div class="item_registro_local">
                <div class="item_registro_info">
                    <strong>
                        ${ehAtiva ? `<span class="badge_local_ativa">Definida no site</span>` : ""}
                        ${escaparHTML(loc.nome)}
                    </strong>
                    <small>${lat}, ${lon} • ${textoQtd}</small>
                </div>
                <div class="item_registro_acoes">
                    ${ehAtiva ? "" : `
                        <button type="button" class="btn_acao_mini" data-acao="ativar-local" data-id="${escaparHTML(loc.id)}">
                            Definir no site
                        </button>
                    `}
                    <button type="button" class="btn_acao_mini" data-acao="mapa-local" data-id="${escaparHTML(loc.id)}">
                        Mapa
                    </button>
                    <button type="button" class="btn_acao_mini perigo" data-acao="excluir-local" data-id="${escaparHTML(loc.id)}">
                        Excluir
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

function sincronizarEstadoLocalizacoesUI() {
    localizacaoAtivaSite = localizacoesCadastradas.find(l => Boolean(l.ativa)) || null;
    atualizarCardLocalizacaoAtiva();
    renderizarSelectLocalizacaoAtiva();
    renderizarListaLocalizacoes();
    atualizarOpcoesFiltroLocalizacao();
}

async function carregarLocalizacoes() {
    if (!rotaLocalizacoesIndisponivel) {
        try {
            const locaisRemotos = await buscarJSON(`${API_URL}/localizacoes`);
            if (Array.isArray(locaisRemotos)) {
                localizacoesCadastradas = locaisRemotos;
                salvarStorageSeguro(STORAGE_LOCALIZACOES, localizacoesCadastradas);
                sincronizarEstadoLocalizacoesUI();
                return;
            }
        } catch (erro) {
            rotaLocalizacoesIndisponivel = true;
            console.info("[ATMOS] Utilizando armazenamento local para localizações até publicação da API:", erro.message);
        }
    }

    localizacoesCadastradas = lerStorageSeguro(STORAGE_LOCALIZACOES);
    const idAtivaSalva = localStorage.getItem(STORAGE_LOCAL_ATIVA_ID);
    if (idAtivaSalva) {
        localizacoesCadastradas = localizacoesCadastradas.map(loc => ({
            ...loc,
            ativa: String(loc.id) === String(idAtivaSalva)
        }));
    }
    sincronizarEstadoLocalizacoesUI();
}

async function definirLocalizacaoAtivaPorId(idEscolhido) {
    const localObj = localizacoesCadastradas.find(l => String(l.id) === String(idEscolhido));
    if (!localObj) {
        exibirFeedback("feedbackLocalAtiva", "Selecione uma localização válida.", "erro");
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
                `"${localObj.nome}" está definida no site! Novas leituras serão atreladas a ela.`,
                "sucesso"
            );
            return;
        } catch (erro) {
            rotaLocalizacoesIndisponivel = true;
        }
    }

    localizacoesCadastradas = localizacoesCadastradas.map(loc => ({
        ...loc,
        ativa: String(loc.id) === String(localObj.id)
    }));
    salvarStorageSeguro(STORAGE_LOCALIZACOES, localizacoesCadastradas);
    try {
        localStorage.setItem(STORAGE_LOCAL_ATIVA_ID, String(localObj.id));
    } catch {
        // Ignora erro
    }
    sincronizarEstadoLocalizacoesUI();
    exibirFeedback(
        "feedbackLocalAtiva",
        `"${localObj.nome}" está definida no site! Novas leituras serão atreladas a ela.`,
        "sucesso"
    );
}

async function aoSubmeterCadastroLocalizacao(evento) {
    evento.preventDefault();

    const inputNome = pegarElemento("inputNomeLocalizacao");
    const inputLat = pegarElemento("inputLatitude");
    const inputLon = pegarElemento("inputLongitude");
    const checkAtiva = pegarElemento("checkDefinirAtiva");

    const nome = (inputNome?.value || "").trim();
    const latitude = Number(String(inputLat?.value || "").replace(",", "."));
    const longitude = Number(String(inputLon?.value || "").replace(",", "."));
    const definirAtiva = checkAtiva ? Boolean(checkAtiva.checked) : true;

    if (!nome) {
        exibirFeedback("feedbackLocalizacao", "Informe o nome da localização.", "erro");
        inputNome?.focus();
        return;
    }

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || inputLat?.value === "") {
        exibirFeedback("feedbackLocalizacao", "Informe uma latitude válida entre -90 e 90.", "erro");
        inputLat?.focus();
        return;
    }

    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180 || inputLon?.value === "") {
        exibirFeedback("feedbackLocalizacao", "Informe uma longitude válida entre -180 e 180.", "erro");
        inputLon?.focus();
        return;
    }

    let novaLocalizacao = null;

    if (!rotaLocalizacoesIndisponivel) {
        try {
            const resposta = await enviarJSON(`${API_URL}/localizacoes`, "POST", {
                nome,
                latitude,
                longitude,
                definir_ativa: definirAtiva
            });
            novaLocalizacao = resposta.localizacao;
            await carregarLocalizacoes();
        } catch (erro) {
            rotaLocalizacoesIndisponivel = true;
        }
    }

    if (!novaLocalizacao) {
        if (definirAtiva) {
            localizacoesCadastradas = localizacoesCadastradas.map(l => ({ ...l, ativa: false }));
        }
        novaLocalizacao = {
            id: Date.now(),
            nome,
            latitude,
            longitude,
            ativa: definirAtiva,
            criado_em: new Date().toISOString()
        };
        localizacoesCadastradas.push(novaLocalizacao);
        salvarStorageSeguro(STORAGE_LOCALIZACOES, localizacoesCadastradas);
        if (definirAtiva) {
            try {
                localStorage.setItem(STORAGE_LOCAL_ATIVA_ID, String(novaLocalizacao.id));
            } catch {
                // Ignora erro
            }
        }
        sincronizarEstadoLocalizacoesUI();
    }

    if (inputNome) inputNome.value = "";
    if (inputLat) inputLat.value = "";
    if (inputLon) inputLon.value = "";
    if (mapa && marcadorCaptura) {
        mapa.removeLayer(marcadorCaptura);
        marcadorCaptura = null;
    }

    renderizarSelectLocalizacaoAtiva(novaLocalizacao.id);
    exibirFeedback(
        "feedbackLocalizacao",
        definirAtiva
            ? `Localização "${nome}" cadastrada e definida no site para as próximas leituras!`
            : `Localização "${nome}" cadastrada com sucesso!`,
        "sucesso"
    );
}

async function aoSubmeterDefinirLocalizacaoAtiva(evento) {
    evento.preventDefault();
    const select = pegarElemento("selectLocalizacaoAtiva");
    const idEscolhido = select?.value;
    if (!idEscolhido) {
        exibirFeedback("feedbackLocalAtiva", "Cadastre ou selecione uma localização.", "erro");
        return;
    }
    await definirLocalizacaoAtivaPorId(idEscolhido);
}

async function excluirLocalizacaoPorId(id) {
    if (!rotaLocalizacoesIndisponivel) {
        try {
            await enviarJSON(`${API_URL}/localizacoes/${encodeURIComponent(id)}`, "DELETE");
            await carregarLocalizacoes();
            await buscarDadosAtuais();
            await buscarHistorico();
            exibirFeedback("feedbackLocalizacao", "Localização removida.", "sucesso");
            return;
        } catch (erro) {
            if (erro.status !== 404) {
                rotaLocalizacoesIndisponivel = true;
            }
        }
    }

    localizacoesCadastradas = localizacoesCadastradas.filter(l => String(l.id) !== String(id));
    if (localStorage.getItem(STORAGE_LOCAL_ATIVA_ID) === String(id)) {
        localStorage.removeItem(STORAGE_LOCAL_ATIVA_ID);
    }
    salvarStorageSeguro(STORAGE_LOCALIZACOES, localizacoesCadastradas);
    sincronizarEstadoLocalizacoesUI();
    historico = historicoBruto.map(item => enriquecerLeituraComLocalizacao(item, false));
    atualizarTabelaHistorico();
    exibirFeedback("feedbackLocalizacao", "Localização removida.", "sucesso");
}

function usarGPSAtual() {
    if (!("geolocation" in navigator)) {
        exibirFeedback("feedbackLocalizacao", "Geolocalização não suportada neste navegador.", "erro");
        return;
    }

    exibirFeedback("feedbackLocalizacao", "Obtendo coordenadas do dispositivo...", "sucesso");
    navigator.geolocation.getCurrentPosition(
        posicao => {
            const lat = Number(posicao.coords.latitude.toFixed(6));
            const lon = Number(posicao.coords.longitude.toFixed(6));
            const inputLat = pegarElemento("inputLatitude");
            const inputLon = pegarElemento("inputLongitude");
            if (inputLat) inputLat.value = lat;
            if (inputLon) inputLon.value = lon;
            exibirFeedback("feedbackLocalizacao", `GPS preenchido: ${lat}, ${lon}`, "sucesso");
        },
        () => {
            exibirFeedback("feedbackLocalizacao", "Não foi possível obter o GPS. Digite ou clique no mapa.", "erro");
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function desativarCapturaMapa() {
    capturaCliqueMapaAtiva = false;
    const btn = pegarElemento("btnSelecionarMapa");
    if (btn) {
        btn.classList.remove("captura_ativa");
        btn.textContent = "Capturar clique no mapa";
    }
}

function alternarCapturaMapa() {
    if (capturaCliqueMapaAtiva) {
        desativarCapturaMapa();
        return;
    }

    capturaCliqueMapaAtiva = true;
    const btn = pegarElemento("btnSelecionarMapa");
    if (btn) {
        btn.classList.add("captura_ativa");
        btn.textContent = "Clique em um ponto no mapa...";
    }

    exibirFeedback("feedbackLocalizacao", "Clique no mapa abaixo para capturar latitude e longitude.", "sucesso");
    const elMapa = pegarElemento("mapaEstacao");
    if (elMapa) {
        elMapa.scrollIntoView({ behavior: "smooth", block: "center" });
    }
}

function inicializarGestaoLocalizacoes() {
    const formLocal = pegarElemento("formCadastroLocalizacao");
    if (formLocal) {
        formLocal.addEventListener("submit", aoSubmeterCadastroLocalizacao);
    }

    const formAtiva = pegarElemento("formDefinirLocalizacaoAtiva");
    if (formAtiva) {
        formAtiva.addEventListener("submit", aoSubmeterDefinirLocalizacaoAtiva);
    }

    const btnGPS = pegarElemento("btnUsarGPS");
    if (btnGPS) {
        btnGPS.addEventListener("click", usarGPSAtual);
    }

    const btnMapa = pegarElemento("btnSelecionarMapa");
    if (btnMapa) {
        btnMapa.addEventListener("click", alternarCapturaMapa);
    }

    const listaLocais = pegarElemento("listaLocalizacoes");
    if (listaLocais) {
        listaLocais.addEventListener("click", evento => {
            const botao = evento.target.closest("button[data-acao]");
            if (!botao) return;
            const id = botao.getAttribute("data-id");
            const acao = botao.getAttribute("data-acao");

            if (acao === "ativar-local") {
                definirLocalizacaoAtivaPorId(id);
            } else if (acao === "mapa-local") {
                const loc = localizacoesCadastradas.find(l => String(l.id) === String(id));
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
            } else if (acao === "excluir-local") {
                excluirLocalizacaoPorId(id);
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