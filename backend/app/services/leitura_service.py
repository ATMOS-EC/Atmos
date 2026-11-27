from app.models.leitura import DadosSensores
from app.repositories import leitura_repository


def converter_adc_para_iqa(valor: float | int | None) -> float | None:
    """Converte leituras ADC brutas de 12 bits (> 150, faixa 0..4095) para escala IQA (0..120)."""
    if valor is None:
        return None
    v = float(valor)
    if v > 150.0:
        return round((min(max(v, 0.0), 4095.0) / 4095.0) * 120.0, 2)
    return round(v, 2)


def converter_adc_para_lux(raw_adc: int | float) -> int:
    """Converte leitura ADC 12-bit (0..4095) do divisor LDR 10kΩ para iluminância em lux (modelo GL5528)."""
    adc = int(min(max(raw_adc, 0), 4095))
    if adc <= 0:
        return 0
    if adc >= 4090:
        return 10000
    razao = adc / (4095.0 - adc)
    return min(int(round(500.0 * (razao ** 1.3))), 10000)


def _formatar(linha: dict) -> dict:
    """Converte a linha do banco para o formato que o frontend usa."""
    data = linha.get("data_hora")
    iqa = converter_adc_para_iqa(linha.get("qualidade_ar"))
    return {
        **linha,
        "qualidade_ar": iqa,
        "qualidadeAr": iqa,
        "latitude": float(linha["latitude"]) if linha.get("latitude") is not None else None,
        "longitude": float(linha["longitude"]) if linha.get("longitude") is not None else None,
        "data_hora": data.isoformat() if data else None,
        "data": data.isoformat() if data else None,
    }


def registrar_leitura(dados: DadosSensores) -> None:
    lux_final = (
        int(max(dados.luminosidade, 0))
        if dados.lux_convertido
        else converter_adc_para_lux(dados.luminosidade)
    )
    dados_convertidos = dados.model_copy(
        update={
            "qualidade_ar": converter_adc_para_iqa(dados.qualidade_ar),
            "luminosidade": lux_final,
        }
    )
    leitura_repository.inserir(dados_convertidos)


def leitura_atual(estacao_id: str) -> dict | None:
    linha = leitura_repository.buscar_ultima(estacao_id)
    return _formatar(linha) if linha else None


def historico(
    estacao_id: str,
    limite: int,
    localizacao_id: int | None = None,
) -> list[dict]:
    linhas = leitura_repository.buscar_historico(estacao_id, limite, localizacao_id)
    # Repositório retorna do mais recente ao mais antigo; gráficos querem ordem cronológica.
    return [_formatar(linha) for linha in reversed(linhas)]
