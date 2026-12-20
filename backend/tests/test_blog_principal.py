import base64
import json

import pytest

from blog_api.principal import ApiError, roles_from_principal


def header(*claims: tuple[str, str]) -> str:
    body = {"auth_typ": "aad", "claims": [{"typ": t, "val": v} for t, v in claims]}
    return base64.b64encode(json.dumps(body).encode()).decode()


def test_roles_are_read_from_every_role_claim_type() -> None:
    value = header(
        ("roles", "Blog.Read"),
        ("http://schemas.microsoft.com/ws/2008/06/identity/claims/role", "Other"),
        ("appid", "not-a-role"),
    )
    assert roles_from_principal(value) == {"Blog.Read", "Other"}


@pytest.mark.parametrize(
    "bad",
    [
        None,
        "",
        "not base64 !!",
        base64.b64encode(b"not json").decode(),
        base64.b64encode(b"[]").decode(),
        base64.b64encode(b'{"claims": 3}').decode(),
    ],
)
def test_a_missing_or_malformed_principal_is_401(bad: str | None) -> None:
    with pytest.raises(ApiError) as e:
        roles_from_principal(bad)
    assert e.value.status == 401


def test_a_deeply_nested_header_is_401_not_a_crash() -> None:
    nested = base64.b64encode(b"[" * 100_000).decode()
    with pytest.raises(ApiError) as e:
        roles_from_principal(nested)
    assert e.value.status == 401
