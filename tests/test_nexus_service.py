"""Tests del microservicio Nexus en modo sin GEMINI_API_KEY (clasificador heurístico)."""
import importlib
import json
import os
import sys
import threading
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def nexus(tmp_path_factory):
    # El módulo crea ./data al importarse: aislarlo en un directorio temporal y sin API key
    workdir = tmp_path_factory.mktemp("nexus")
    old_cwd = os.getcwd()
    os.chdir(workdir)
    os.environ["GEMINI_API_KEY"] = ""
    sys.path.insert(0, str(ROOT))
    try:
        module = importlib.import_module("nexus_service")
        yield module
    finally:
        sys.path.remove(str(ROOT))
        os.chdir(old_cwd)


@pytest.fixture(scope="module")
def server(nexus):
    httpd = nexus.ThreadingHTTPServer(("127.0.0.1", 0), nexus.NexusRequestHandler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


def post(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as res:
        return json.loads(res.read())


def test_runs_without_gemini(nexus):
    assert nexus.gemini_client is None


@pytest.mark.parametrize("text,expected", [
    ("Pagar el impuesto que vence mañana", "ROJO"),
    ("Quiero soltar esta culpa", "BLANCO"),
])
def test_heuristic_classification(nexus, text, expected):
    result = nexus.process_thought_with_gemini(text)
    assert result.raw_thought == text
    assert result.smoke_color == nexus.SmokeColor[expected]


def test_deconstruct_returns_steps(nexus):
    result = nexus.deconstruct_goal_with_gemini("Lanzar la landing del proyecto")
    assert result.atomic_steps
    assert result.estimated_total_minutes > 0
    assert result._ia is False  # sin clave es plantilla, y la app lo dice


def test_health_endpoint(server):
    with urllib.request.urlopen(f"{server}/health") as res:
        body = json.loads(res.read())
    assert body["status"] == "UP"
    # Público: no dice qué proveedor ni qué modelo hay detrás
    assert "model" not in body and "jarvis" not in body and "gemini_active" not in body


def test_thought_endpoint(server):
    body = post(f"{server}/api/nexus/thought", {"text": "Algo urgente y crítico"})
    assert body["thought_type"] == "urgente"


def test_mail_status_never_exposes_password(nexus, server):
    nexus.mail_manager.config["gmail_app_password"] = "abcd efgh ijkl mnop"
    with urllib.request.urlopen(f"{server}/api/nexus/mail/status") as res:
        raw = res.read().decode()
    assert "abcd" not in raw
    assert "gmail_app_password" not in raw


def test_unmatched_thought_is_flagged(nexus):
    # El catch-all heurístico no debe hacerse pasar por una clasificación real
    result = nexus.process_thought_with_gemini("xyz qwerty")
    assert result.matched is False


def test_matched_thought_is_flagged(nexus):
    assert nexus.process_thought_with_gemini("Pagar la tarjeta que vence").matched is True


def test_python_and_browser_classify_the_same(nexus):
    # Mismas frases que tests/js/captura-parser.test.mjs: ambos leen js/clasificador-reglas.js
    casos = json.loads((ROOT / "tests" / "clasificacion_casos.json").read_text(encoding="utf-8"))["casos"]
    for frase, esperado in casos:
        category, _ = nexus.classify_local(frase)
        assert category == esperado, frase


def test_unmatched_reference_phrase_is_not_invented(nexus):
    result = nexus.process_thought_with_gemini("Estoy satisfecho con el avance")
    assert result.matched is False


def test_head_health_returns_200(server):
    req = urllib.request.Request(f"{server}/health", method="HEAD")
    with urllib.request.urlopen(req) as res:
        assert res.status == 200



def test_ai_models_configurables(nexus, monkeypatch):
    monkeypatch.delenv("NEXUS_AI_MODELS", raising=False)
    assert nexus.ai_models() == ["gemini-flash-latest", "gemini-flash-lite-latest"]
    monkeypatch.setenv("NEXUS_AI_MODELS", " modelo-a , ,modelo-b ")
    assert nexus.ai_models() == ["modelo-a", "modelo-b"]
    monkeypatch.setenv("NEXUS_AI_MODELS", " , ")
    assert nexus.ai_models() == ["gemini-flash-latest", "gemini-flash-lite-latest"]


# ---------------- Correo: conexión SMTP verificada (hallazgo H3) y puerto 465 (H4) ----------------
class _FakeSMTP:
    instancias = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.context = host, port, context
        self.tls_context = None
        self.enviados = []
        _FakeSMTP.instancias.append(self)

    def ehlo(self):
        pass

    def starttls(self, context=None):
        self.tls_context = context

    def login(self, user, pwd):
        pass

    def sendmail(self, de, para, msg):
        self.enviados.append((de, para))

    def quit(self):
        pass

    def close(self):
        pass


class _FakeSMTPSSL(_FakeSMTP):
    pass


@pytest.fixture
def smtp_falso(nexus, monkeypatch):
    import ssl
    _FakeSMTP.instancias = []
    monkeypatch.setattr(nexus.smtplib, "SMTP", _FakeSMTP)
    monkeypatch.setattr(nexus.smtplib, "SMTP_SSL", _FakeSMTPSSL)
    monkeypatch.setitem(nexus.mail_manager.config, "gmail_user", "dueno@gmail.com")
    monkeypatch.setitem(nexus.mail_manager.config, "gmail_app_password", "abcd efgh ijkl mnop")
    return ssl


def _verifica_certificado(contexto, ssl):
    return contexto is not None and contexto.verify_mode == ssl.CERT_REQUIRED and contexto.check_hostname


def test_starttls_587_comprueba_el_certificado(nexus, smtp_falso, monkeypatch):
    monkeypatch.setitem(nexus.mail_manager.config, "smtp_port", 587)
    assert nexus.mail_manager.enviar_sistema("ana@ejemplo.com", "Asunto", "Texto") is True
    conexion = _FakeSMTP.instancias[-1]
    assert type(conexion) is _FakeSMTP and conexion.port == 587
    # Sin contexto, smtplib usa uno que NO comprueba el certificado (CERT_NONE)
    assert _verifica_certificado(conexion.tls_context, smtp_falso)
    assert conexion.enviados == [("dueno@gmail.com", ["ana@ejemplo.com"])]


def test_puerto_465_usa_tls_directo_y_envia(nexus, smtp_falso, monkeypatch):
    # Antes: SMTP()+starttls() en el 465 fallaba siempre (recuperar contraseña incluido)
    monkeypatch.setitem(nexus.mail_manager.config, "smtp_port", 465)
    assert nexus.mail_manager.enviar_sistema("ana@ejemplo.com", "Asunto", "Texto") is True
    conexion = _FakeSMTP.instancias[-1]
    assert type(conexion) is _FakeSMTPSSL and conexion.port == 465
    assert _verifica_certificado(conexion.context, smtp_falso)
    assert conexion.enviados


def test_recordatorio_programado_usa_conexion_verificada(nexus, smtp_falso, monkeypatch):
    monkeypatch.setitem(nexus.mail_manager.config, "smtp_port", 587)
    monkeypatch.setattr(nexus.mail_manager, "_save_reminders", lambda: None)
    aviso = {"task_title": "Llamar", "recipient": "dueno@gmail.com", "status": "pending"}
    nexus.mail_manager._send_scheduled_email(aviso)
    assert aviso["status"] == "sent"
    assert _verifica_certificado(_FakeSMTP.instancias[-1].tls_context, smtp_falso)


def test_prueba_de_conexion_verifica_en_ambos_puertos(nexus, smtp_falso, monkeypatch):
    monkeypatch.setattr(nexus.mail_manager, "save_config", lambda cfg: None)
    res = nexus.mail_manager.test_connection("dueno@gmail.com", "abcdefghijklmnop", "dueno@gmail.com")
    assert res["success"] is True
    assert _verifica_certificado(_FakeSMTP.instancias[0].tls_context, smtp_falso)
