from fastapi import APIRouter, HTTPException

from app.config import ESTACAO_PADRAO
from app.database import BancoNaoConfigurado
from app.models.localizacao import LocalizacaoAtivaDefinir
from app.services import localizacao_service

router = APIRouter(prefix="/localizacoes", tags=["localizações"])


def _erro_banco(erro: Exception) -> HTTPException:
    if isinstance(erro, BancoNaoConfigurado):
        return HTTPException(status_code=503, detail=str(erro))
    return HTTPException(status_code=503, detail=f"Erro no banco de dados: {erro}")


@router.get("")
def listar_localizacoes(estacao_id: str = ESTACAO_PADRAO):
    """Retorna as duas localizações predefinidas do projeto e indica qual está selecionada."""
    try:
        return localizacao_service.listar_localizacoes(estacao_id)
    except Exception as erro:
        raise _erro_banco(erro)


@router.get("/ativa")
def obter_localizacao_ativa(estacao_id: str = ESTACAO_PADRAO):
    """Retorna a localização atualmente selecionada no site."""
    try:
        return {"ativa": localizacao_service.obter_localizacao_ativa(estacao_id)}
    except Exception as erro:
        raise _erro_banco(erro)


@router.put("/ativa")
def definir_localizacao_ativa(dados: LocalizacaoAtivaDefinir):
    """Seleciona entre as localizações predefinidas qual receberá as novas leituras."""
    try:
        ativa = localizacao_service.definir_localizacao_ativa(dados)
    except Exception as erro:
        raise _erro_banco(erro)

    if ativa is None:
        raise HTTPException(status_code=404, detail="Localização predefinida não encontrada")

    return {
        "mensagem": "Localização selecionada com sucesso! As próximas leituras serão atreladas a ela.",
        "ativa": ativa,
    }
