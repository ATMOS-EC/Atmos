from app.database import obter_conexao
from app.models.leitura import DadosSensores
from app.repositories.localizacao_repository import garantir_tabelas_na_conexao

SELECT_LEITURAS_COM_LOCALIZACAO = """
    SELECT
        l.id_leitura,
        l.estacao_id,
        l.temperatura,
        l.umidade,
        l.pressao,
        l.qualidade_ar,
        l.luminosidade,
        l.data_hora,
        l.localizacao_id,
        loc.nome AS localizacao,
        loc.latitude,
        loc.longitude
    FROM leituras l
    LEFT JOIN localizacoes loc
        ON loc.id = l.localizacao_id
"""


def inserir(dados: DadosSensores) -> None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        conexao.execute(
            """
            INSERT INTO leituras
                (estacao_id, temperatura, umidade, pressao, qualidade_ar, luminosidade, localizacao_id)
            VALUES (
                %s, %s, %s, %s, %s, %s,
                COALESCE(
                    (SELECT localizacao_id FROM estacao_localizacao_ativa WHERE estacao_id = %s),
                    1
                )
            );
            """,
            (
                dados.estacao_id,
                dados.temperatura,
                dados.umidade,
                dados.pressao,
                dados.qualidade_ar,
                dados.luminosidade,
                dados.estacao_id,
            ),
        )


def buscar_ultima(estacao_id: str) -> dict | None:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        return conexao.execute(
            f"""
            {SELECT_LEITURAS_COM_LOCALIZACAO}
            WHERE l.estacao_id = %s
            ORDER BY l.data_hora DESC
            LIMIT 1;
            """,
            (estacao_id,),
        ).fetchone()


def buscar_historico(
    estacao_id: str,
    limite: int,
    localizacao_id: int | None = None,
) -> list[dict]:
    with obter_conexao() as conexao:
        garantir_tabelas_na_conexao(conexao)
        if localizacao_id is not None:
            return conexao.execute(
                f"""
                {SELECT_LEITURAS_COM_LOCALIZACAO}
                WHERE l.estacao_id = %s
                  AND l.localizacao_id = %s
                ORDER BY l.data_hora DESC
                LIMIT %s;
                """,
                (estacao_id, localizacao_id, limite),
            ).fetchall()

        return conexao.execute(
            f"""
            {SELECT_LEITURAS_COM_LOCALIZACAO}
            WHERE l.estacao_id = %s
            ORDER BY l.data_hora DESC
            LIMIT %s;
            """,
            (estacao_id, limite),
        ).fetchall()
