from typing import Literal

from pydantic import BaseModel, Field

LOCALIZACOES_FIXAS = (
    {
        "id": 1,
        "nome": "Casa do Davi - Campo Limpo",
        "latitude": -23.640000,
        "longitude": -46.770444,
    },
    {
        "id": 2,
        "nome": "Casa do José - Interlagos",
        "latitude": -23.662900,
        "longitude": -46.684200,
    },
)

IDS_LOCALIZACOES_FIXAS = {item["id"] for item in LOCALIZACOES_FIXAS}
ID_LOCALIZACAO_PADRAO = 1


class LocalizacaoAtivaDefinir(BaseModel):
    """Seleciona qual das localizações predefinidas está ativa no site."""

    localizacao_id: Literal[1, 2]
    estacao_id: str | None = Field(default=None, max_length=20)
