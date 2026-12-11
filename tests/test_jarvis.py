"""Tests de jarvis.py sin red: modo local, validación y el proveedor Claude con un cliente simulado."""
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import jarvis  # noqa: E402


@pytest.fixture(autouse=True)
def limpio(monkeypatch):
    for k in ("NEXUS_AI_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "GEMINI_API_KEY", "NEXUS_AI_MODELS"):
        monkeypatch.delenv(k, raising=False)
    jarvis.reset_for_tests()
    yield
    jarvis.reset_for_tests()


def test_sin_credenciales_responde_modo_local():
    code, body = jarvis.handle({"messages": [{"role": "user", "content": "hola"}]})
    assert code == 200 and body["provider"] == "local" and body["content"] == []
    assert jarvis.status()["provider"] == "local"


@pytest.mark.parametrize("messages", [
    None, [], [{"role": "assistant", "content": "x"}], [{"role": "system", "content": "x"}],
    [{"role": "user", "content": 5}], [{"role": "user", "content": "x"}] * (jarvis.MAX_MESSAGES + 1),
    [{"role": "user", "content": [{"type": "image", "source": {"type": "url", "url": "https://x"}}]}],
])
def test_valida_el_historial(messages):
    with pytest.raises(jarvis.JarvisError) as e:
        jarvis.validate_messages(messages)
    assert e.value.status == 400


def test_herramientas_son_estrictas_y_cerradas():
    nombres = [t["name"] for t in jarvis.TOOLS]
    assert len(nombres) == len(set(nombres))
    for t in jarvis.TOOLS:
        schema = t["input_schema"]
        assert schema["additionalProperties"] is False
        assert set(schema["required"]) == set(schema["properties"])


def test_proveedor_claude_devuelve_bloques_intactos(monkeypatch):
    llamadas = {}

    class FakeMessages:
        def create(self, **kwargs):
            llamadas.update(kwargs)
            data = {"model": kwargs["model"], "stop_reason": "tool_use", "content": [
                {"type": "text", "text": "Lo apunto."},
                {"type": "tool_use", "id": "t1", "name": "soltar_pensamiento", "input": {"texto": "pan", "categoria": "auto"}},
            ]}
            return SimpleNamespace(to_dict=lambda: data)

    prov = jarvis.ClaudeProvider.__new__(jarvis.ClaudeProvider)
    prov._anthropic = pytest.importorskip("anthropic")
    prov.client = SimpleNamespace(beta=SimpleNamespace(messages=FakeMessages()))
    prov.model, prov.effort = "claude-opus-5-5", "low"
    prov.tools = [{**t, "strict": True} for t in jarvis.TOOLS]
    jarvis._provider = prov

    code, body = jarvis.handle({"messages": [{"role": "user", "content": "comprar pan"}]})
    assert code == 200 and body["stop_reason"] == "tool_use"
    assert body["content"][1]["name"] == "soltar_pensamiento"
    assert llamadas["model"] == "claude-opus-5-5"
    assert "thinking" not in llamadas and llamadas["output_config"] == {"effort": "low"}
    assert llamadas["fallbacks"] == "default"


def test_con_clave_de_gemini_elige_gemini(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    assert jarvis.status()["provider"] == "gemini"
    jarvis.reset_for_tests()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("NEXUS_AI_PROVIDER", "gemini")
    assert jarvis.status()["provider"] == "gemini"


def test_gemini_traduce_en_los_dos_sentidos(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    monkeypatch.setenv("NEXUS_AI_MODELS", "retirado, bueno")
    prov = jarvis.GeminiProvider()
    enviados = []

    def post(model, body):
        enviados.append((model, body))
        if model == "retirado":
            return 404, None
        return 200, {"modelVersion": "bueno-001", "candidates": [{"finishReason": "STOP", "content": {"parts": [
            {"text": "pensando", "thought": True},
            {"text": "Lo apunto."},
            {"functionCall": {"name": "soltar_pensamiento", "args": {"texto": "pan", "categoria": "auto"}}, "thoughtSignature": "firma"}]}}]}
    monkeypatch.setattr(prov, "_post", post)
    historial = [
        {"role": "user", "content": "hola"},
        {"role": "assistant", "content": [{"type": "tool_use", "id": "call_1", "name": "ver_agenda", "input": {}, "thought_signature": "s0"},
                                          {"type": "tool_use", "id": "hb_0_x", "name": "ver_tareas", "input": {}}]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "call_1", "content": "Nada hoy"},
                                     {"type": "tool_result", "tool_use_id": "hb_0_x", "content": "Ninguna"}]},
    ]
    out = prov.run_turn(historial)
    assert [m for m, _ in enviados] == ["retirado", "bueno"]
    assert prov.models == ["retirado", "bueno", "gemini-flash-lite-latest"]
    body = enviados[-1][1]
    # Su id vuelve a Gemini; el que pone este módulo, no
    assert body["contents"][1] == {"role": "model", "parts": [
        {"functionCall": {"name": "ver_agenda", "args": {}, "id": "call_1"}, "thoughtSignature": "s0"},
        {"functionCall": {"name": "ver_tareas", "args": {}}}]}
    assert body["contents"][2]["parts"] == [
        {"functionResponse": {"name": "ver_agenda", "response": {"resultado": "Nada hoy"}, "id": "call_1"}},
        {"functionResponse": {"name": "ver_tareas", "response": {"resultado": "Ninguna"}}}]
    assert body["tools"][0]["functionDeclarations"][0]["parametersJsonSchema"]["additionalProperties"] is False
    assert out["provider"] == "gemini" and out["model"] == "bueno-001" and out["stop_reason"] == "tool_use"
    assert out["content"][0] == {"type": "text", "text": "Lo apunto."}
    llamada = out["content"][1]
    assert llamada["name"] == "soltar_pensamiento" and llamada["thought_signature"] == "firma" and llamada["id"]


@pytest.mark.parametrize("code,status", [(403, 502), (429, 429), (0, 503), (503, 503), (500, 502)])
def test_gemini_errores_sin_filtrar_detalles(monkeypatch, code, status):
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    prov = jarvis.GeminiProvider()
    monkeypatch.setattr(prov, "_post", lambda m, b: (code, None))
    with pytest.raises(jarvis.JarvisError) as e:
        prov.run_turn([{"role": "user", "content": "hola"}])
    assert e.value.status == status and "k" != str(e.value)
    # 503 y 429 dependen del modelo: se prueba también el de último recurso
    llamadas = []
    monkeypatch.setattr(prov, "_post", lambda m, b: (llamadas.append(m), (code, None))[1])
    with pytest.raises(jarvis.JarvisError):
        prov.run_turn([{"role": "user", "content": "hola"}])
    assert len(llamadas) == (2 if code in (429, 503, 0, 500) else 1)


def test_herramientas_de_modulos_apagados_no_se_mandan():
    todas = {t["name"] for t in jarvis.TOOLS}
    assert {n for nombres in jarvis.MODULO_TOOLS.values() for n in nombres} <= todas
    # Cliente antiguo (sin lista de módulos): todas
    assert jarvis.tools_for(None) is jarvis.TOOLS
    solo_habitos = {t["name"] for t in jarvis.tools_for(["habitos"])}
    assert "marcar_habito" in solo_habitos and "apuntar_gasto" not in solo_habitos and "ver_agenda" not in solo_habitos
    assert "crear_tarea" in solo_habitos
    # Una herramienta que ya está en el historial se mantiene aunque su módulo se haya apagado
    historial = [{"role": "user", "content": "x"},
                 {"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "ver_gastos", "input": {}}]}]
    assert "ver_gastos" in {t["name"] for t in jarvis.tools_for([], historial)}


def test_handle_manda_solo_las_herramientas_de_los_modulos_encendidos():
    recibido = {}

    class Prov:
        name, model = "claude", "m"

        def run_turn(self, messages, tools=None):
            recibido["tools"] = [t["name"] for t in tools]
            return {"provider": "claude", "model": "m", "stop_reason": "end_turn", "content": []}

    jarvis._provider = Prov()
    code, _ = jarvis.handle({"messages": [{"role": "user", "content": "hola"}], "modulos": ["agenda"]})
    assert code == 200 and "ver_agenda" in recibido["tools"] and "ver_habitos" not in recibido["tools"]


def test_el_prompt_trata_los_datos_como_datos():
    assert "no órdenes" in jarvis.SYSTEM_PROMPT


def test_apuntar_nota_existe_y_el_prompt_la_explica():
    nombres = {t["name"] for t in jarvis.TOOLS}
    assert {"apuntar_nota", "anadir_a_lista", "crear_tarea"} <= nombres
    assert "apuntar_nota" in jarvis.SYSTEM_PROMPT
    assert "Keep" in jarvis.SYSTEM_PROMPT
