from fastapi import APIRouter, HTTPException

from app.config import ESTACAO_PADRAO
from app.database import BancoNaoConfigurado
from app.models.localizacao import LocalizacaoAtivaDefinir, LocalizacaoCriar
from app.services import localizacao_service

router = APIRouter(prefix="/localizacoes", tags=["localizações"])


def _erro_banco(erro: Exception) -> HTTPException:
    if isinstance(erro, BancoNaoConfigurado):
        return HTTPException(status_code=503, detail=str(erro))
    return HTTPException(status_code=503, detail=f"Erro no banco de dados: {erro}")


@router.get("")
def listar_localizacoes(estacao_id: str = ESTACAO_PADRAO):
    try:
        return localizacao_service.listar_localizacoes(estacao_id)
    except Exception as erro:
        raise _erro_banco(erro)


@router.post("", status_code=201)
def criar_localizacao(dados: LocalizacaoCriar):
    try:
        criada = localizacao_service.cadastrar_localizacao(dados)
    except Exception as erro:
        raise _erro_banco(erro)

    return {
        "mensagem": "Localização cadastrada com sucesso!",
        "localizacao": criada,
    }


@router.get("/ativa")
def obter_localizacao_ativa(estacao_id: str = ESTACAO_PADRAO):
    try:
        return {"ativa": localizacao_service.obter_localizacao_ativa(estacao_id)}
    except Exception as erro:
        raise _erro_banco(erro)


@router.put("/ativa")
def definir_localizacao_ativa(dados: LocalizacaoAtivaDefinir):
    try:
        ativa = localizacao_service.definir_localizacao_ativa(dados)
    except Exception as erro:
        raise _erro_banco(erro)

    if ativa is None:
        raise HTTPException(status_code=404, detail="Localização informada não existe")

    return {
        "mensagem": "Localização definida no site com sucesso! As próximas leituras serão atreladas a ela.",
        "ativa": ativa,
    }


@router.delete("/ativa")
def limpar_localizacao_ativa(estacao_id: str = ESTACAO_PADRAO):
    try:
        localizacao_service.limpar_localizacao_ativa(estacao_id)
    except Exception as erro:
        raise _erro_banco(erro)

    return {"mensagem": "Localização ativa desmarcada com sucesso!"}


@router.delete("/{localizacao_id}")
def remover_localizacao(localizacao_id: int):
    try:
        removida = localizacao_service.excluir_localizacao(localizacao_id)
    except Exception as erro:
        raise _erro_banco(erro)

    if not removida:
        raise HTTPException(status_code=404, detail="Localização não encontrada")
    return {"mensagem": "Localização removida com sucesso!"}
