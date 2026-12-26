"""The server's own tools, prompts and resource templates, as the SDK registers them.

Each is an entry of the SDK's managers beside whatever the owner of a server adds to it, so listing,
adding, removing and a name used twice are the SDK's own rules for both. The SDK would derive an
entry from a Python function; these hold what the compiled code advertises, and hand a request to
the method of `mcpserver._Server` that runs the compiled code.

`mcpserver` imports this when it builds a server and not before: a hook loads that module too, and
three pydantic classes are of no use to it.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from mcp.server.mcpserver.prompts import Prompt
from mcp.server.mcpserver.prompts.base import PromptArgument
from mcp.server.mcpserver.resources import ResourceTemplate, TextResource
from mcp.server.mcpserver.resources.templates import DEFAULT_RESOURCE_SECURITY
from mcp.server.mcpserver.tools import Tool
from mcp.shared.uri_template import UriTemplate
from mcp.types import Tool as ListedTool

__all__ = [
    "OwnPrompt",
    "OwnTemplate",
    "OwnTool",
    "own_prompt",
    "own_template",
    "own_tool",
]


class OwnTool(Tool):
    """A tool that `answer` runs: `(name, arguments, context)`, awaited."""

    answer: Callable[[str, dict[str, Any], Any], Awaitable[Any]]

    async def run(self, arguments: Any, context: Any, convert_result: bool = False) -> Any:
        return await self.answer(self.name, arguments, context)


class OwnPrompt(Prompt):
    """A prompt that `answer` renders: `(name, arguments, context)`, awaited, to its messages."""

    answer: Callable[[str, dict[str, Any] | None, Any], Awaitable[Any]]

    async def render(self, arguments: Any, context: Any) -> Any:
        return await self.answer(self.name, arguments, context)


class OwnTemplate(ResourceTemplate):
    """A resource template that `answer` reads: `(uri)`, awaited, to the text."""

    answer: Callable[[str], Awaitable[str]]

    async def create_resource(self, uri: str, params: Any, context: Any) -> Any:
        text = await self.answer(uri)
        return TextResource(uri=uri, name=self.name, mime_type=self.mime_type, text=text)


# `model_construct`: the function and what the SDK derives from it (`fn`, `fn_metadata`,
# `is_async`) are what these entries do not have, and only the methods replaced above read them.


def own_tool(advertised: dict[str, Any], answer: Any) -> OwnTool:
    listed = ListedTool.model_validate(advertised)
    tool = OwnTool.model_construct(
        name=listed.name,
        title=listed.title,
        description=listed.description,
        parameters=listed.input_schema,
        annotations=listed.annotations,
        answer=answer,
    )
    # A `cached_property` of the SDK's, which reads the instance's dict first.
    tool.__dict__["output_schema"] = listed.output_schema
    return tool


def own_prompt(advertised: dict[str, Any], answer: Any) -> OwnPrompt:
    arguments = [PromptArgument.model_validate(argument) for argument in advertised["arguments"]]
    return OwnPrompt.model_construct(**{**advertised, "arguments": arguments, "answer": answer})


def own_template(advertised: dict[str, Any], answer: Any) -> OwnTemplate:
    return OwnTemplate.model_construct(
        uri_template=advertised["uriTemplate"],
        name=advertised["name"],
        description=advertised["description"],
        mime_type=advertised["mimeType"],
        parsed_template=UriTemplate.parse(advertised["uriTemplate"]),
        security=DEFAULT_RESOURCE_SECURITY,
        answer=answer,
    )
