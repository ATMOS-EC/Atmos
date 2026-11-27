from app.models.leitura import DadosSensores
from app.repositories import leitura_repository


def _formatar(linha: dict) -> dict:
    """Converte a linha do banco para o formato que o frontend usa."""
    data = linha.get("data_hora")
    return {
        **linha,
        "qualidadeAr": linha.get("qualidade_ar"),
        "latitude": float(linha["latitude"]) if linha.get("latitude") is not None else None,
        "longitude": float(linha["longitude"]) if linha.get("longitude") is not None else None,
        "data_hora": data.isoformat() if data else None,
        "data": data.isoformat() if data else None,
    }


def registrar_leitura(dados: DadosSensores) -> None:
    leitura_repository.inserir(dados)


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
