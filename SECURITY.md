# Security policy

## Reporting a vulnerability

Please report it privately, not in a public issue or pull request:
[report a vulnerability](https://github.com/Ink01101011/bantamkit/security/advisories/new)
(the repository's **Security** tab, **Report a vulnerability**).

Useful in a report: the version, the operating system and the Node or Python version, what an attacker controls, the
smallest steps or files that show it, and what happens. Leave out real keys, tokens and private data.

The report stays private between you and the maintainers until a fix is released. Fixes are described in the
release notes and, where it matters to users, in a GitHub security advisory that credits you unless you ask otherwise.

## Supported versions

Fixes go into a new release of the `bantamkit-mcp` npm package and the `bantamkit` package on PyPI.
Only the latest release is supported, so please check that it still shows the problem.

## What counts

- Opening or working in a folder makes bantamkit run a program or load code from that folder.
- A tool or a hook reads, writes or deletes files outside the places its documentation names.
- A document, a memory or a file from someone else makes a tool or a hook hang or use all memory.
- A key, a token or private text reaches a log, an error message or another service.

A memory store and the files a tool is asked to read are data: text in them that tries to instruct the model is a
risk of every agent, and is a vulnerability here only when bantamkit itself acts on it.
