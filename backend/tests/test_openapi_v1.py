import json

import jsonschema
import pytest
from conftest import REPO_ROOT

DOC = json.loads((REPO_ROOT / "openapi" / "v1.json").read_text())


def response(path: str, status: str) -> dict:
    """The response object, following a `$ref` into `components/responses`."""
    found = DOC["paths"][path]["get"]["responses"][status]
    if "$ref" in found:
        prefix = "#/components/responses/"
        assert found["$ref"].startswith(prefix), found["$ref"]
        found = DOC["components"]["responses"][found["$ref"][len(prefix) :]]
    return found


def example(path: str, status: str, name: str = "default") -> dict:
    media = next(iter(response(path, status)["content"].values()))
    return media["examples"][name]["value"]


@pytest.mark.parametrize(
    ("path", "status"),
    [
        ("/v1/posts", "200"),
        ("/v1/posts/{slug}", "200"),
        ("/v1/media/{mediaId}", "200"),
        ("/v1/posts/{slug}/audio", "200"),
        ("/v1/posts/{slug}", "401"),
        ("/v1/posts/{slug}", "404"),
    ],
)
def test_every_example_validates_against_its_schema(path: str, status: str) -> None:
    media = next(iter(response(path, status)["content"].values()))
    schema = {"$ref": media["schema"]["$ref"], "components": DOC["components"]}
    jsonschema.Draft202012Validator.check_schema(schema)
    jsonschema.Draft202012Validator(schema).validate(example(path, status))
