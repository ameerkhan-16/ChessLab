import pytest
from app.core.config import Settings
from app.api.routes.auth import _deliver_code


def test_production_refuses_default_secret_key():
    cfg = Settings(
        environment="production",
        secret_key="chesslab-dev-secret-key-change-in-production",
    )
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        cfg.validate_production_security()


def test_production_allows_strong_secret_key():
    cfg = Settings(
        environment="production",
        secret_key="a-very-strong-random-production-secret-key",
    )
    cfg.validate_production_security()


def test_deliver_code_only_returns_code_in_development(monkeypatch):
    from app.api.routes import auth as auth_mod

    monkeypatch.setattr(
        auth_mod,
        "get_settings",
        lambda: Settings(environment="staging", smtp_host=None, sms_webhook_url=None),
    )
    _, dev_code = _deliver_code("verify_account", "user@example.com", "123456")
    assert dev_code is None

    monkeypatch.setattr(
        auth_mod,
        "get_settings",
        lambda: Settings(
            environment="production",
            secret_key="strong-prod-secret",
            smtp_host=None,
            sms_webhook_url=None,
        ),
    )
    _, prod_code = _deliver_code("verify_account", "user@example.com", "123456")
    assert prod_code is None

    monkeypatch.setattr(
        auth_mod,
        "get_settings",
        lambda: Settings(environment="development", smtp_host=None, sms_webhook_url=None),
    )
    _, ok_code = _deliver_code("verify_account", "user@example.com", "123456")
    assert ok_code == "123456"
