from app.config import ESTACAO_PADRAO
from app.models.localizacao import LocalizacaoAtivaDefinir, LocalizacaoCriar
from app.repositories import localizacao_repository


def _formatar_localizacao(linha: dict) -> dict:
    criado = linha.get("criado_em")
    atualizado = linha.get("atualizado_em")
    saida = {
        "id": linha["id"],
        "nome": linha["nome"],
        "latitude": float(linha["latitude"]),
        "longitude": float(linha["longitude"]),
        "ativa": bool(linha.get("ativa", False)),
        "total_leituras": int(linha.get("total_leituras") or 0),
        "criado_em": criado.isoformat() if hasattr(criado, "isoformat") else criado,
    }
    if atualizado is not None:
        saida["atualizado_em"] = atualizado.isoformat() if hasattr(atualizado, "isoformat") else atualizado
    return saida


def cadastrar_localizacao(dados: LocalizacaoCriar) -> dict:
    estacao = (dados.estacao_id or ESTACAO_PADRAO).strip() or ESTACAO_PADRAO
    criada = localizacao_repository.criar_localizacao(
        dados.nome,
        dados.latitude,
        dados.longitude,
    )
    if dados.definir_ativa:
        definida = localizacao_repository.definir_localizacao_ativa(estacao, criada["id"])
        if definida:
            return _formatar_localizacao(definida)

    return _formatar_localizacao(criada)


def listar_localizacoes(estacao_id: str = ESTACAO_PADRAO) -> list[dict]:
    return [_formatar_localizacao(item) for item in localizacao_repository.listar_localizacoes(estacao_id)]


def obter_localizacao_ativa(estacao_id: str = ESTACAO_PADRAO) -> dict | None:
    ativa = localizacao_repository.obter_localizacao_ativa(estacao_id)
    if not ativa:
        return None
    return _formatar_localizacao({**ativa, "ativa": True})


def definir_localizacao_ativa(dados: LocalizacaoAtivaDefinir) -> dict | None:
    estacao = (dados.estacao_id or ESTACAO_PADRAO).strip() or ESTACAO_PADRAO
    definida = localizacao_repository.definir_localizacao_ativa(estacao, dados.localizacao_id)
    return _formatar_localizacao(definida) if definida else None


def limpar_localizacao_ativa(estacao_id: str = ESTACAO_PADRAO) -> None:
    localizacao_repository.limpar_localizacao_ativa(estacao_id)


def excluir_localizacao(localizacao_id: int) -> bool:
    return localizacao_repository.excluir_localizacao(localizacao_id)
